export function opsConsolePage(): string {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Dellivery Ops</title><style>
*{box-sizing:border-box}body{margin:0;background:#f4f7f8;color:#17232a;font:14px system-ui,-apple-system,Segoe UI,sans-serif}.top{padding:18px 28px;background:#073c4b;color:#fff;display:flex;justify-content:space-between;align-items:center}.layout{display:grid;grid-template-columns:1.1fr .9fr;gap:18px;max-width:1400px;margin:20px auto;padding:0 20px}.banner{grid-column:1/-1;display:none;padding:10px 14px;border-radius:8px;background:#fdecea;color:#8a1f11;border:1px solid #f5c2be}.metrics{grid-column:1/-1;display:grid;grid-template-columns:repeat(auto-fit,minmax(145px,1fr));gap:12px}.card,.panel{background:#fff;border:1px solid #dce4e7;border-radius:10px;padding:16px}.label{font-size:11px;color:#60727b;text-transform:uppercase}.value{font-size:23px;font-weight:700;margin-top:5px}.filters{display:flex;flex-wrap:wrap;gap:8px;margin:12px 0}.filters input,.filters select,.filters button{padding:8px;border:1px solid #c8d3d7;border-radius:6px;background:white;font:inherit}.filters input{flex:1;min-width:160px}.filters button{background:#0c6c72;color:white;border-color:#0c6c72;cursor:pointer}.case{display:grid;grid-template-columns:115px 1fr auto;gap:9px;padding:12px 4px;border-top:1px solid #edf1f2;align-items:center}.case.clickable{cursor:pointer}.case.clickable:hover{background:#f6fbfb}.case-right{display:flex;flex-direction:column;align-items:flex-end;gap:6px}.muted{color:#60727b}.badge{align-self:start;padding:3px 7px;border-radius:99px;background:#e7f4f2;color:#075e54;font-size:12px}.badge.warn{background:#fff0e5;color:#a03f1e}.report-alert{padding:9px 11px;background:#fff0e5;color:#8a3c20;border:1px solid #efc8b7;border-radius:7px;margin:10px 0;font-size:13px}.report-action{margin:7px 0 0;padding:5px 8px;border:0;border-radius:5px;background:#8a3c20;color:#fff;cursor:pointer}.recommendation{grid-column:2/-1;color:#34514d;font-size:12px;line-height:1.4;padding-bottom:7px}.recommendation strong{font-weight:700}.toolbar{display:flex;flex-wrap:wrap;gap:8px;align-items:center;margin:10px 0}.btn{padding:8px 12px;border:0;border-radius:6px;font-weight:700;cursor:pointer;text-decoration:none;font-size:13px;display:inline-block}.btn:disabled{opacity:.55;cursor:not-allowed}.takeover{background:#be4f2b;color:#fff}.resolve{background:#0c6c72;color:#fff}.close{background:#5c6b73;color:#fff}.start-chat{background:#075e54;color:#fff;padding:5px 9px;font-size:12px}.chat-link{background:#e7f4f2;color:#075e54}.reply-box{display:flex;flex-direction:column;gap:8px;margin:12px 0;padding:12px;background:#f7fbfb;border:1px solid #dce4e7;border-radius:8px}.reply-box textarea{width:100%;min-height:68px;padding:8px;border:1px solid #c8d3d7;border-radius:6px;font:inherit;resize:vertical}.message{padding:10px;border-radius:8px;background:#eff7f6;margin:8px 0;white-space:pre-wrap}.inbound{background:#fff3d8}.msg-meta{font-size:11px;color:#60727b;margin-top:4px}.action-row,.timeline{font-size:12px;border-top:1px solid #edf1f2;padding:8px 0}.action-meta{color:#60727b;font-size:11px;margin-top:3px;word-break:break-all}@media(max-width:850px){.layout{grid-template-columns:1fr}.metrics{grid-template-columns:repeat(2,1fr)}}</style></head><body>
<header class="top"><strong>Dellivery NDR Ops</strong><span id="refreshed" style="font-size:12px;opacity:.85">Human review and delivery recovery</span></header>
<main class="layout">
  <div id="banner" class="banner"></div>
  <section class="metrics" id="metrics"></section>
  <section class="panel">
    <h2>Cases</h2>
    <div class="filters">
      <input id="search" type="search" placeholder="Search AWB or brand">
      <select id="status"><option value="">All statuses</option><option>UNCONTACTED</option><option>OPEN</option><option>COLLECTING_REATTEMPT</option><option>COLLECTING_ADDRESS</option><option>AWAITING_CONFIRMATION</option><option>PENDING_WRITE</option><option>RESOLVED</option><option>OPTED_OUT</option><option>CLOSED_POLITELY</option><option>HUMAN_QUEUE</option><option>HUMAN_OWNED</option></select>
      <select id="owner"><option value="">All owners</option><option>AUTOMATION</option><option>HUMAN</option></select>
      <select id="reason"><option value="">All reasons</option><option>CUSTOMER_NOT_REACHABLE</option><option>ADDRESS_ISSUE</option><option>FUTURE_DELIVERY_REQUESTED</option><option>CUSTOMER_REFUSED</option><option>COD_NOT_READY</option></select>
      <button id="refresh">Refresh</button>
    </div>
    <div id="cases"></div>
  </section>
  <section class="panel">
    <h2>Conversation and timeline</h2>
    <div id="detail" class="muted">Select a conversation case to inspect it.</div>
  </section>
</main>
<script>
const cases=document.querySelector('#cases'),detail=document.querySelector('#detail'),metrics=document.querySelector('#metrics'),status=document.querySelector('#status'),owner=document.querySelector('#owner'),reason=document.querySelector('#reason'),search=document.querySelector('#search'),banner=document.querySelector('#banner'),refreshed=document.querySelector('#refreshed');
const terminal=new Set(['RESOLVED','OPTED_OUT','CLOSED_POLITELY']);
let selectedId=null,searchTimer=null;
function escapeHtml(value){return String(value??'').replace(/[&<>'"]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;',"'":'&#39;','"':'&quot;'}[c]))}
function badgeClass(value){return value==='UNKNOWN'||value==='FAILED'||value==='HUMAN_QUEUE'||value==='HUMAN_OWNED'||value==='PENDING_WRITE'?'badge warn':'badge'}
function showError(message){banner.textContent=message;banner.style.display='block'}
function clearError(){banner.textContent='';banner.style.display='none'}
async function apiJson(url,options){const r=await fetch(url,options);let data=null;try{data=await r.json()}catch{}if(!r.ok){throw new Error((data&&data.error)||('Request failed ('+r.status+')'))}return data}
async function load(){
  try{
    clearError();
    const p=new URLSearchParams();
    if(status.value)p.set('status',status.value);
    if(owner.value)p.set('owner',owner.value);
    if(reason.value)p.set('reason',reason.value);
    if(search.value.trim())p.set('search',search.value.trim());
    const [caseData,metricData]=await Promise.all([apiJson('/api/ops/cases?'+p),apiJson('/api/ops/metrics')]);
    const syncEnabled=Boolean(caseData.syncEnabled);
    const percent=value=>value===null?'—':value+'%';
    metrics.innerHTML=[['Uncontacted inbox',metricData.inboxOpen],['Conversations contacted',metricData.contacted],['Conversations resolved',metricData.resolved],['Successful TMS writes',metricData.successfulTmsWrites],['Reported deliveries',metricData.reportedDelivered],['Reported RTOs',metricData.reportedRto],['Outcome coverage',percent(metricData.outcomeCoveragePercent)],['Treatment delivery rate',percent(metricData.pilot.treatment.deliveryRatePercent)],['Control delivery rate',percent(metricData.pilot.control.deliveryRatePercent)],['Opt-outs',metricData.optOuts??0],['Human queue/owned',metricData.humanHandoffs??metricData.humanOwned],['Median resolve',metricData.medianTimeToResolveMinutes===null?'—':Math.round(metricData.medianTimeToResolveMinutes)+' min']].map(([k,v])=>'<div class="card"><div class="label">'+escapeHtml(k)+'</div><div class="value">'+escapeHtml(v)+'</div></div>').join('');
    cases.innerHTML=(caseData.cases||[]).map(c=>'<div class="case'+(c.id?' clickable':'')+'" data-id="'+escapeHtml(c.id||'')+'"><strong>'+escapeHtml(c.awb)+'</strong><div><div>'+escapeHtml(c.reason)+'</div><span class="muted">'+escapeHtml(c.brand||c.language||'')+(c.cohort?' · cohort '+escapeHtml(c.cohort):'')+'</span></div><div class="case-right"><span class="'+badgeClass(c.status)+'">'+escapeHtml(c.status)+'</span>'+(c.type==='INBOX'&&c.cohort==='CONTROL'?'<span class="muted">Use existing desk workflow</span>':c.type==='INBOX'&&syncEnabled?'<button class="btn start-chat" data-awb="'+escapeHtml(c.awb)+'">Start chat</button>':'')+'</div><div class="recommendation"><strong>Suggested next step:</strong> '+escapeHtml(c.recommendation?.action)+'<br><span>Why: '+escapeHtml(c.recommendation?.rationale)+'</span></div></div>').join('')||'<p class="muted">No cases match these filters.</p>';
    document.querySelectorAll('.case.clickable[data-id]').forEach(el=>el.onclick=()=>showCase(el.dataset.id));
    document.querySelectorAll('.start-chat[data-awb]').forEach(btn=>btn.onclick=async(ev)=>{
      ev.stopPropagation();
      btn.disabled=true;
      try{
        const started=await apiJson('/api/ops/inbox/'+encodeURIComponent(btn.dataset.awb)+'/start',{method:'POST'});
        await load();
        if(started.conversation_id)await showCase(started.conversation_id);
      }catch(err){showError(err.message||'Unable to start chat');btn.disabled=false}
    });
    refreshed.textContent='Updated '+new Date().toLocaleTimeString();
  }catch(err){showError(err.message||'Failed to load ops data')}
}
function renderCase(c){
  const conv=c.conversation;
  selectedId=conv.id;
  const isTerminal=terminal.has(conv.status);
  const canTakeOver=conv.owner==='AUTOMATION'&&!isTerminal;
  const canReply=conv.owner==='HUMAN'&&conv.status==='HUMAN_OWNED';
  const canResolve=conv.status!=='OPTED_OUT'&&!isTerminal;
  const actionsHtml=(c.actions||[]).length?(c.actions.map(a=>'<div class="action-row"><strong>'+escapeHtml(a.type)+'</strong> <span class="'+badgeClass(a.status)+'">'+escapeHtml(a.status)+'</span><div class="action-meta">Attempts: '+escapeHtml(a.attempts)+' · Key: '+escapeHtml(String(a.idempotencyKey||'').slice(0,16))+'…'+(a.lastError?' · Error: '+escapeHtml(a.lastError):'')+'</div></div>').join('')):'<p class="muted">No TMS actions recorded.</p>';
  const reports=(c.timeline||[]).filter(t=>t.eventType==='CUSTOMER_REPORTED_NDR_ISSUE');
  const reportsHtml=reports.map(t=>{
    const reviewed=t.metadata?.reviewStatus==='REVIEWED';
    return '<div class="report-alert">Customer reported '+escapeHtml(t.metadata?.reportType==='MISSING'?'a missing courier event':'incorrect delivery information')+' · '+escapeHtml(reviewed?'Reviewed':'Pending review')+' · '+escapeHtml(new Date(t.createdAt).toLocaleString())+(reviewed?'':'<button class="report-action" data-case-id="'+escapeHtml(conv.id)+'" data-report-id="'+escapeHtml(t.id)+'">Mark reviewed</button>')+'</div>';
  }).join('');
  const timelineHtml=(c.timeline||[]).length?(c.timeline.map(t=>'<div class="timeline">'+escapeHtml(t.eventType)+' · '+escapeHtml(new Date(t.createdAt).toLocaleString())+'</div>').join('')):'<p class="muted">No timeline events yet.</p>';
  const controls='<div class="toolbar"><a class="btn chat-link" target="_blank" rel="noopener" href="/chat/'+encodeURIComponent(conv.id)+'">Open chat</a>'+(canTakeOver?'<button class="btn takeover" id="takeover">Take over</button>':'')+(canResolve?'<button class="btn resolve" id="resolve">Mark resolved</button><button class="btn close" id="close-case">Close politely</button>':'')+'</div>';
  const replyForm=canReply?'<form class="reply-box" id="reply-form"><label for="reply-text"><strong>Send human reply</strong></label><textarea id="reply-text" maxlength="4000" placeholder="Write a message to the customer..."></textarea><button class="btn resolve" id="reply-send" type="submit">Send reply</button></form>':'';
  detail.innerHTML='<div><strong>'+escapeHtml(conv.awb)+'</strong> <span class="'+badgeClass(conv.status)+'">'+escapeHtml(conv.status)+'</span></div><p class="muted">Owner: '+escapeHtml(conv.owner)+' · '+escapeHtml(conv.reason)+' · '+escapeHtml(conv.brand||'')+'</p>'+reportsHtml+controls+replyForm+'<h3>Messages</h3>'+(c.messages||[]).map(m=>'<div class="message '+(m.direction==='INBOUND'?'inbound':'')+'">'+escapeHtml(m.text)+'<div class="msg-meta">'+escapeHtml(m.direction)+' · '+escapeHtml(new Date(m.createdAt).toLocaleString())+'</div></div>').join('')+'<h3>TMS Actions</h3>'+actionsHtml+'<h3>Timeline</h3>'+timelineHtml;
  const takeoverBtn=document.querySelector('#takeover');
  if(takeoverBtn)takeoverBtn.onclick=async()=>{takeoverBtn.disabled=true;try{clearError();renderCase(await apiJson('/api/ops/cases/'+encodeURIComponent(conv.id)+'/takeover',{method:'POST'}));await load()}catch(err){showError(err.message);takeoverBtn.disabled=false}};
  const resolveBtn=document.querySelector('#resolve');
  if(resolveBtn)resolveBtn.onclick=async()=>{resolveBtn.disabled=true;try{clearError();renderCase(await apiJson('/api/ops/cases/'+encodeURIComponent(conv.id)+'/resolve',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({resolution:'RESOLVED'})}));await load()}catch(err){showError(err.message);resolveBtn.disabled=false}};
  const closeBtn=document.querySelector('#close-case');
  if(closeBtn)closeBtn.onclick=async()=>{closeBtn.disabled=true;try{clearError();renderCase(await apiJson('/api/ops/cases/'+encodeURIComponent(conv.id)+'/resolve',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({resolution:'CLOSED_POLITELY'})}));await load()}catch(err){showError(err.message);closeBtn.disabled=false}};
  const replyFormEl=document.querySelector('#reply-form');
  if(replyFormEl)replyFormEl.onsubmit=async(ev)=>{ev.preventDefault();const input=document.querySelector('#reply-text'),sendBtn=document.querySelector('#reply-send');const text=input.value.trim();if(!text)return;sendBtn.disabled=true;try{clearError();renderCase(await apiJson('/api/ops/cases/'+encodeURIComponent(conv.id)+'/messages',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({text})}));await load()}catch(err){showError(err.message);sendBtn.disabled=false}};
  document.querySelectorAll('.report-action[data-report-id]').forEach(btn=>btn.onclick=async()=>{btn.disabled=true;try{clearError();await apiJson('/api/ops/cases/'+encodeURIComponent(btn.dataset.caseId)+'/evidence-reports/'+encodeURIComponent(btn.dataset.reportId)+'/review',{method:'POST'});await load();await showCase(conv.id)}catch(err){showError(err.message);btn.disabled=false}});
}
async function showCase(id){if(!id)return;try{clearError();renderCase(await apiJson('/api/ops/cases/'+encodeURIComponent(id)))}catch(err){showError(err.message||'Failed to load case')}}
document.querySelector('#refresh').onclick=()=>{load();if(selectedId)showCase(selectedId)};
status.onchange=load;owner.onchange=load;reason.onchange=load;
search.oninput=()=>{clearTimeout(searchTimer);searchTimer=setTimeout(load,250)};
load();</script></body></html>`;
}
