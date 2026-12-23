import type { ConversationLanguage, NdrReason, PendingOutcome } from "./types.js";

type CopyKey =
  | "initial"
  | "optOut"
  | "close"
  | "redirect"
  | "noPromise"
  | "confirm"
  | "confirmCancelled"
  | "needAddress"
  | "needPincode"
  | "needSlot"
  | "needSlotForDate"
  | "anySlotForDate"
  | "needDateForSlot"
  | "invalidDate"
  | "pendingWrite"
  | "humanQueue"
  | "resolved"
  | "reminder";

const copy: Record<ConversationLanguage, Record<CopyKey, string>> = {
  en: {
    initial: "We could not complete your delivery. Reply with a suitable date and morning, afternoon, or evening slot; you can also update the address, switch to prepaid, or request return.",
    optOut: "You have been opted out. We will not send further delivery messages.",
    close: "Sorry for the inconvenience. I will close this chat and our support team can help if needed.",
    redirect: "I can help only with this delivery. Would you like to reschedule, update the address, switch to prepaid, or return it?",
    noPromise: "I cannot offer a discount or refund. I can help reschedule, switch to prepaid, or arrange a return.",
    confirm: "Please confirm: {summary}. Reply Yes to proceed or No to change.",
    confirmCancelled: "Okay, I have not updated your delivery yet. Tell me what you would like to change — reschedule, update the address, switch to prepaid, or return it.",
    needAddress: "Please share house/flat and street, landmark, city, and 6-digit pincode.",
    needPincode: "Please share a valid 6-digit serviceable pincode to continue.",
    needSlot: "Please choose a date from today to the next 3 days (not Sunday) and morning, afternoon, or evening.",
    needSlotForDate: "Got it — {date}. Please choose morning, afternoon, or evening.",
    anySlotForDate: "For {date}, our courier needs one preferred delivery window. Please choose morning, afternoon, or evening.",
    needDateForSlot: "{slot} works. Please choose a date from today to the next 3 days (not Sunday).",
    invalidDate: "That date is not available. Please choose a date from today to the next 3 days, excluding Sunday.",
    pendingWrite: "We have received your request and are confirming the delivery update.",
    humanQueue: "I have shared this with our support team for help.",
    resolved: "Done. Your delivery request has been updated.",
    reminder: "A quick reminder: reply if you would like help with this delivery."
  },
  hinglish: {
    initial: "Delivery complete nahi ho paayi. Date aur morning, afternoon ya evening slot bhejiye; address update, prepaid ya return bhi kar sakte hain.",
    optOut: "Aap opt out ho gaye hain. Hum aage delivery messages nahi bhejenge.",
    close: "Pareshani ke liye maaf kijiye. Main chat close kar raha hoon; zarurat par support team help karegi.",
    redirect: "Main sirf is delivery mein help kar sakta hoon. Reschedule, address update, prepaid ya return chahiye?",
    noPromise: "Main discount ya refund promise nahi kar sakta. Reschedule, prepaid ya return mein help kar sakta hoon.",
    confirm: "Confirm karein: {summary}. Aage badhne ke liye Haan likhein ya badalne ke liye Nahi.",
    confirmCancelled: "Theek hai, maine abhi update nahi kiya. Batayein kya badalna hai — reschedule, address update, prepaid ya return?",
    needAddress: "House/flat aur street, landmark, city aur 6-digit pincode bhejiye.",
    needPincode: "Aage badhne ke liye valid 6-digit serviceable pincode bhejiye.",
    needSlot: "Aaj se agle 3 din tak (Sunday nahi) date aur morning, afternoon ya evening slot chuniye.",
    needSlotForDate: "Theek hai — {date}. Please morning, afternoon ya evening slot chuniye.",
    anySlotForDate: "{date} ke liye courier ko ek delivery slot chahiye. Please morning, afternoon ya evening chuniye.",
    needDateForSlot: "{slot} chalega. Please aaj se agle 3 din tak (Sunday nahi) ek date chuniye.",
    invalidDate: "Yeh date available nahi hai. Please aaj se agle 3 din ke beech (Sunday chhodkar) ek date chuniye.",
    pendingWrite: "Aapki request mil gayi hai, hum delivery update confirm kar rahe hain.",
    humanQueue: "Maine yeh request hamari support team ko forward kar di hai.",
    resolved: "Ho gaya. Aapki delivery request update ho gayi hai.",
    reminder: "Ek reminder: is delivery mein help chahiye toh reply kijiye."
  },
  hi: {
    initial: "डिलीवरी पूरी नहीं हो सकी। तारीख और सुबह, दोपहर या शाम का स्लॉट भेजें; पता बदलने, प्रीपेड या रिटर्न में भी मदद कर सकते हैं।",
    optOut: "आपको ऑप्ट आउट कर दिया गया है। आगे कोई डिलीवरी संदेश नहीं भेजा जाएगा।",
    close: "असुविधा के लिए क्षमा करें। मैं यह चैट बंद कर रहा हूँ; ज़रूरत पर सहायता टीम मदद करेगी।",
    redirect: "मैं केवल इस डिलीवरी में मदद कर सकता हूँ। क्या आप रीशेड्यूल, पता बदलना, प्रीपेड या रिटर्न चाहते हैं?",
    noPromise: "मैं छूट या रिफंड का वादा नहीं कर सकता। रीशेड्यूल, प्रीपेड या रिटर्न में मदद कर सकता हूँ।",
    confirm: "कृपया पुष्टि करें: {summary}। आगे बढ़ने के लिए हाँ लिखें या बदलने के लिए नहीं।",
    confirmCancelled: "ठीक है, अभी कोई बदलाव नहीं किया गया है। बताएं आप क्या करना चाहते हैं — रीशेड्यूल, पता बदलना, प्रीपेड या रिटर्न?",
    needAddress: "कृपया घर/फ्लैट और सड़क, लैंडमार्क, शहर और 6 अंकों का पिनकोड भेजें।",
    needPincode: "आगे बढ़ने के लिए सही 6 अंकों का सेवा-योग्य पिनकोड भेजें।",
    needSlot: "आज से अगले 3 दिनों में (रविवार नहीं) तारीख और सुबह, दोपहर या शाम का स्लॉट चुनें।",
    needSlotForDate: "ठीक है — {date}। कृपया सुबह, दोपहर या शाम में से एक स्लॉट चुनें।",
    anySlotForDate: "{date} के लिए कूरियर को एक पसंदीदा समय स्लॉट चाहिए। कृपया सुबह, दोपहर या शाम चुनें।",
    needDateForSlot: "{slot} ठीक है। कृपया आज से अगले 3 दिनों में (रविवार नहीं) कोई तारीख चुनें।",
    invalidDate: "यह तारीख उपलब्ध नहीं है। कृपया आज से अगले 3 दिनों में (रविवार को छोड़कर) तारीख चुनें।",
    pendingWrite: "हमें आपका अनुरोध मिल गया है और हम डिलीवरी अपडेट की पुष्टि कर रहे हैं।",
    humanQueue: "मैंने इसे मदद के लिए हमारी सहायता टीम को भेज दिया है।",
    resolved: "हो गया। आपकी डिलीवरी रिक्वेस्ट अपडेट हो गई है।",
    reminder: "एक रिमाइंडर: इस डिलीवरी में मदद चाहिए तो जवाब दें।"
  },
  ta: {
    initial: "டெலிவரியை முடிக்க முடியவில்லை. தேதி மற்றும் காலை, மதியம் அல்லது மாலை நேரத்தை அனுப்புங்கள்; முகவரி மாற்றம், ப்ரீபெய்ட் அல்லது ரிட்டர்னுக்கும் உதவலாம்.",
    optOut: "நீங்கள் opt out செய்யப்பட்டுள்ளீர்கள். இனி டெலிவரி செய்திகளை அனுப்ப மாட்டோம்.",
    close: "சிரமத்திற்கு மன்னிக்கவும். இந்த உரையாடலை முடிக்கிறேன்; தேவைப்பட்டால் உதவிக்குழு உதவும்.",
    redirect: "இந்த டெலிவரியில் மட்டுமே உதவ முடியும். மறுநேரம், முகவரி மாற்றம், ப்ரீபெய்ட் அல்லது ரிட்டர்ன் வேண்டுமா?",
    noPromise: "தள்ளுபடி அல்லது ரிஃபண்ட் வாக்குறுதி அளிக்க முடியாது. மறுநேரம், ப்ரீபெய்ட் அல்லது ரிட்டர்னுக்கு உதவலாம்.",
    confirm: "உறுதிப்படுத்தவும்: {summary}. தொடர ஆம் அல்லது மாற்ற இல்லை என்று பதிலளிக்கவும்.",
    confirmCancelled: "சரி, இன்னும் எந்த மாற்றமும் செய்யவில்லை. மறுநேரம், முகவரி மாற்றம், ப்ரீபெய்ட் அல்லது ரிட்டர்ன் — என்ன செய்ய விரும்புகிறீர்கள்?",
    needAddress: "வீடு/பிளாட் மற்றும் தெரு, லேண்ட்மார்க், நகரம், 6 இலக்க பின்கோடு அனுப்புங்கள்.",
    needPincode: "தொடர சரியான 6 இலக்க சேவை கிடைக்கும் பின்கோடு அனுப்புங்கள்.",
    needSlot: "இன்று முதல் அடுத்த 3 நாட்களுக்குள் (ஞாயிறு அல்ல) தேதி மற்றும் காலை, மதியம் அல்லது மாலை நேரத்தைத் தேர்ந்தெடுக்கவும்.",
    needSlotForDate: "சரி — {date}. தயவுசெய்து காலை, மதியம் அல்லது மாலை நேரத்தைத் தேர்ந்தெடுக்கவும்.",
    anySlotForDate: "{date} அன்று டெலிவரி செய்ய ஒரு நேரத்தைத் தேர்வு செய்ய வேண்டும். தயவுசெய்து காலை, மதியம் அல்லது மாலை நேரத்தைத் தேர்ந்தெடுக்கவும்.",
    needDateForSlot: "{slot} சரி. இன்று முதல் அடுத்த 3 நாட்களுக்குள் (ஞாயிறு அல்ல) ஒரு தேதியைத் தேர்ந்தெடுக்கவும்.",
    invalidDate: "இந்த தேதி கிடைக்கவில்லை. இன்று முதல் அடுத்த 3 நாட்களுக்குள் (ஞாயிறு தவிர) ஒரு தேதியைத் தேர்ந்தெடுக்கவும்.",
    pendingWrite: "உங்கள் கோரிக்கை கிடைத்துள்ளது; டெலிவரி புதுப்பிப்பை உறுதிப்படுத்தி வருகிறோம்.",
    humanQueue: "உதவிக்காக இதை எங்கள் ஆதரவுக் குழுவுக்கு அனுப்பியுள்ளேன்.",
    resolved: "முடிந்தது. உங்கள் டெலிவரி கோரிக்கை புதுப்பிக்கப்பட்டது.",
    reminder: "ஒரு நினைவூட்டல்: இந்த டெலிவரியில் உதவி வேண்டுமெனில் பதிலளிக்கவும்."
  }
};

export function messageFor(language: ConversationLanguage, key: CopyKey, replacements: Record<string, string> = {}): string {
  return Object.entries(replacements).reduce(
    (text, [placeholder, value]) => text.replace(`{${placeholder}}`, value),
    copy[language][key]
  );
}

const localizedReasons: Record<ConversationLanguage, Record<NdrReason, string>> = {
  en: {
    CUSTOMER_NOT_REACHABLE: "we could not reach you",
    ADDRESS_ISSUE: "the delivery address needs correction",
    COD_NOT_READY: "cash payment could not be collected",
    CUSTOMER_REFUSED: "the order was marked as refused",
    FUTURE_DELIVERY_REQUESTED: "a later delivery was requested"
  },
  hinglish: {
    CUSTOMER_NOT_REACHABLE: "delivery ke time aapse contact nahi ho saka",
    ADDRESS_ISSUE: "delivery address sahi karne ki zarurat hai",
    COD_NOT_READY: "cash payment collect nahi ho saka",
    CUSTOMER_REFUSED: "order delivery ke time refuse mark hua tha",
    FUTURE_DELIVERY_REQUESTED: "baad mein delivery ki request ki gayi thi"
  },
  hi: {
    CUSTOMER_NOT_REACHABLE: "डिलीवरी के समय आपसे संपर्क नहीं हो सका",
    ADDRESS_ISSUE: "डिलीवरी पते में सुधार की आवश्यकता है",
    COD_NOT_READY: "कैश भुगतान प्राप्त नहीं हो सका",
    CUSTOMER_REFUSED: "डिलीवरी के समय ऑर्डर मना किया हुआ दर्ज हुआ था",
    FUTURE_DELIVERY_REQUESTED: "बाद में डिलीवरी का अनुरोध किया गया था"
  },
  ta: {
    CUSTOMER_NOT_REACHABLE: "டெலிவரி நேரத்தில் உங்களைத் தொடர்பு கொள்ள முடியவில்லை",
    ADDRESS_ISSUE: "டெலிவரி முகவரியைச் சரிசெய்ய வேண்டும்",
    COD_NOT_READY: "பணம் வசூலிக்க முடியவில்லை",
    CUSTOMER_REFUSED: "டெலிவரியின்போது ஆர்டர் மறுக்கப்பட்டதாகப் பதிவு செய்யப்பட்டது",
    FUTURE_DELIVERY_REQUESTED: "பின்னர் டெலிவரி செய்யக் கோரப்பட்டிருந்தது"
  }
};

export function openingMessage(language: ConversationLanguage, context: { brand: string; productName: string | null; reason: NdrReason; attemptedAt: Date | null }): string {
  const item = context.productName ? (language === "en" ? `your ${context.productName}` : context.productName) : (language === "hi" ? "आपका ऑर्डर" : language === "ta" ? "உங்கள் ஆர்டர்" : language === "hinglish" ? "aapka order" : "your order");
  const attempted = context.attemptedAt ? ` on ${new Intl.DateTimeFormat("en-IN", { timeZone: "Asia/Kolkata", day: "numeric", month: "short" }).format(context.attemptedAt)}` : "";
  const reason = localizedReasons[language][context.reason];
  if (language === "hinglish") return `Namaste, Dellivery se message hai. ${context.brand} ka ${item} deliver nahi ho saka${attempted} kyunki ${reason}. Main delivery reschedule, address update, prepaid ya return mein help kar sakta hoon. Aap kya karna chahenge?`;
  if (language === "hi") return `नमस्ते, Dellivery से संदेश है। ${context.brand} का ${item}${attempted} डिलीवर नहीं हो सका क्योंकि ${reason}। मैं रीशेड्यूल, पता बदलने, प्रीपेड या रिटर्न में मदद कर सकता हूँ। आप क्या करना चाहेंगे?`;
  if (language === "ta") return `வணக்கம், இது Dellivery. ${context.brand} இன் ${item}${attempted} டெலிவரி முடியவில்லை, ஏனெனில் ${reason}. மறுநேரம், முகவரி மாற்றம், ப்ரீபெய்ட் அல்லது ரிட்டர்னுக்கு உதவ முடியும். நீங்கள் என்ன செய்ய விரும்புகிறீர்கள்?`;
  return `Hi, this is Dellivery about ${item} from ${context.brand}. We could not complete the delivery${attempted} because ${reason}. I can help reschedule it, update the address, switch to prepaid, or arrange a return. What would you prefer?`;
}

export function formatOutcomeSummary(outcome: PendingOutcome, language: ConversationLanguage): string {
  if (outcome.type === "REATEMPT") {
    if (language === "hinglish") return `${outcome.payload.date} (${outcome.payload.slot}) ko delivery`;
    if (language === "hi") return `${outcome.payload.date}, ${slotLabel(outcome.payload.slot, "hi")} को डिलीवरी`;
    if (language === "ta") return `${outcome.payload.date}, ${slotLabel(outcome.payload.slot, "ta")} டெலிவரி`;
    return `delivery on ${outcome.payload.date}, ${outcome.payload.slot}`;
  }
  if (outcome.type === "ADDRESS_UPDATE") {
    const cityPart = outcome.payload.city ? `, ${outcome.payload.city}` : "";
    if (language === "hinglish") return `naye address ${outcome.payload.line1}, ${outcome.payload.landmark} ke paas${cityPart} ${outcome.payload.pincode}`;
    if (language === "hi") return `नया पता ${outcome.payload.line1}, ${outcome.payload.landmark} के पास${cityPart} ${outcome.payload.pincode}`;
    if (language === "ta") return `புதிய முகவரி ${outcome.payload.line1}, ${outcome.payload.landmark} அருகில்${cityPart} ${outcome.payload.pincode}`;
    return `address ${outcome.payload.line1}, near ${outcome.payload.landmark}${cityPart} ${outcome.payload.pincode}`;
  }
  if (outcome.type === "PREPAID") {
    if (language === "hinglish") return "payment mode prepaid karna";
    if (language === "hi") return "भुगतान मोड प्रीपेड में बदलना";
    if (language === "ta") return "கட்டண முறையை ப்ரீபெய்டாக மாற்றுவது";
    return "change payment mode to prepaid";
  }
  if (language === "hinglish") return "is order ko return (RTO) karna";
  if (language === "hi") return "इस ऑर्डर को रिटर्न (RTO) करना";
  if (language === "ta") return "இந்த ஆர்டரை ரிட்டர்ன் (RTO) செய்வது";
  return "return this order";
}

function slotLabel(slot: "morning" | "afternoon" | "evening", language: ConversationLanguage): string {
  if (language === "hi") return slot === "morning" ? "सुबह" : slot === "afternoon" ? "दोपहर" : "शाम";
  if (language === "ta") return slot === "morning" ? "காலை" : slot === "afternoon" ? "மதியம்" : "மாலை";
  return slot;
}
