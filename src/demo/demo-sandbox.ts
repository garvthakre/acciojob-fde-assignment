export type DemoMessage = {
  direction: "CUSTOMER" | "ASSISTANT" | "OPERATOR";
  text: string;
  createdAt: string;
};

export type DemoCase = {
  id: string;
  awb: string;
  brand: string;
  product: string;
  reason: string;
  attemptedAt: string | null;
  evidenceSource: string;
  status: "OPEN" | "HUMAN_OWNED" | "RESOLVED";
  owner: "AUTOMATION" | "HUMAN";
  messages: DemoMessage[];
};

const initialCases: DemoCase[] = [
  {
    id: "demo-wakefit",
    awb: "DEMO-WKF-2041",
    brand: "Wakefit",
    product: "Kurta",
    reason: "Courier could not reach the customer",
    attemptedAt: "20 Dec 2026, 3:00 PM IST",
    evidenceSource: "Synthetic TMS NDR record",
    status: "OPEN",
    owner: "AUTOMATION",
    messages: [
      {
        direction: "ASSISTANT",
        text: "Hi, this is Dellivery about your Wakefit Kurta. The synthetic delivery record shows an unsuccessful attempt. I can help review the recorded details or connect you with an operator.",
        createdAt: "2026-12-20T09:00:00.000Z"
      }
    ]
  },
  {
    id: "demo-missing-time",
    awb: "DEMO-NDR-2042",
    brand: "Demo Home",
    product: "Bedding set",
    reason: "Address issue reported",
    attemptedAt: null,
    evidenceSource: "Synthetic TMS NDR record",
    status: "OPEN",
    owner: "AUTOMATION",
    messages: [
      {
        direction: "ASSISTANT",
        text: "The synthetic record shows an address issue for your Demo Home order. The exact delivery-attempt time is not available in this record.",
        createdAt: "2026-12-20T09:05:00.000Z"
      }
    ]
  },
  {
    id: "demo-resolved",
    awb: "DEMO-NDR-2043",
    brand: "Demo Market",
    product: "Water bottle",
    reason: "Later delivery requested",
    attemptedAt: "20 Dec 2026, 5:15 PM IST",
    evidenceSource: "Synthetic TMS NDR record",
    status: "RESOLVED",
    owner: "HUMAN",
    messages: [
      {
        direction: "ASSISTANT",
        text: "This synthetic case has already been resolved by an operator.",
        createdAt: "2026-12-20T11:00:00.000Z"
      },
      {
        direction: "OPERATOR",
        text: "The case was closed in the demo sandbox.",
        createdAt: "2026-12-20T11:10:00.000Z"
      }
    ]
  }
];
const maxMessagesPerCase = 100;

type DemoActionResult =
  | { kind: "ok"; case: DemoCase }
  | { kind: "not_found" }
  | { kind: "conflict"; message: string };

export class DemoSandbox {
  private cases = this.seedCases();

  state() {
    const cases = [...this.cases.values()].map(({ messages, ...summary }) => summary);
    return {
      demo: true,
      cases,
      metrics: this.metrics()
    };
  }

  getCase(id: string): DemoCase | null {
    const value = this.cases.get(id);
    return value ? this.copyCase(value) : null;
  }

  takeOver(id: string): DemoActionResult {
    const demoCase = this.cases.get(id);
    if (!demoCase) return { kind: "not_found" };
    if (demoCase.status === "RESOLVED") {
      return { kind: "conflict", message: "Resolved demo cases cannot be taken over." };
    }
    demoCase.owner = "HUMAN";
    demoCase.status = "HUMAN_OWNED";
    return { kind: "ok", case: this.copyCase(demoCase) };
  }

  sendOperatorMessage(id: string, text: string): DemoActionResult {
    const demoCase = this.cases.get(id);
    if (!demoCase) return { kind: "not_found" };
    if (demoCase.status !== "HUMAN_OWNED" || demoCase.owner !== "HUMAN") {
      return { kind: "conflict", message: "Take over the demo case before sending an operator reply." };
    }
    if (demoCase.messages.length >= maxMessagesPerCase) {
      return { kind: "conflict", message: "This synthetic conversation reached its message limit. Reset the demo to continue." };
    }
    demoCase.messages.push(this.message("OPERATOR", text));
    return { kind: "ok", case: this.copyCase(demoCase) };
  }

  receiveCustomerMessage(id: string, text: string): DemoActionResult {
    const demoCase = this.cases.get(id);
    if (!demoCase) return { kind: "not_found" };
    if (demoCase.status === "RESOLVED") {
      return { kind: "conflict", message: "This synthetic demo case is resolved." };
    }
    if (demoCase.messages.length >= maxMessagesPerCase) {
      return { kind: "conflict", message: "This synthetic conversation reached its message limit. Reset the demo to continue." };
    }
    demoCase.messages.push(this.message("CUSTOMER", text));
    demoCase.messages.push(this.message("ASSISTANT", this.scriptedAnswer(demoCase, text)));
    return { kind: "ok", case: this.copyCase(demoCase) };
  }

  resolve(id: string): DemoActionResult {
    const demoCase = this.cases.get(id);
    if (!demoCase) return { kind: "not_found" };
    if (demoCase.status !== "HUMAN_OWNED" || demoCase.owner !== "HUMAN") {
      return { kind: "conflict", message: "Take over the demo case before resolving it." };
    }
    demoCase.status = "RESOLVED";
    return { kind: "ok", case: this.copyCase(demoCase) };
  }

  reset() {
    this.cases = this.seedCases();
    return { demo: true, cases: [...this.cases.values()].map(({ messages, ...summary }) => summary), metrics: this.metrics() };
  }

  private metrics() {
    const cases = [...this.cases.values()];
    return {
      totalCases: cases.length,
      openCases: cases.filter((demoCase) => demoCase.status !== "RESOLVED").length,
      resolvedCases: cases.filter((demoCase) => demoCase.status === "RESOLVED").length,
      customerMessages: cases.reduce((total, demoCase) => total + demoCase.messages.filter((message) => message.direction === "CUSTOMER").length, 0),
      operatorMessages: cases.reduce((total, demoCase) => total + demoCase.messages.filter((message) => message.direction === "OPERATOR").length, 0)
    };
  }

  private scriptedAnswer(demoCase: DemoCase, text: string): string {
    const normalized = text.toLowerCase();
    if (/(kitne\s+baje|what\s+time|time\s+was|எந்த\s+நேரம்|எத்தனை\s+மணி)/u.test(normalized)) {
      return demoCase.attemptedAt
        ? `The synthetic record shows a delivery attempt recorded at ${demoCase.attemptedAt}. This is the recorded attempt time; it does not confirm when the courier reached your door.`
        : "The exact delivery-attempt time is not available in this synthetic record, so I cannot confirm when the courier attempted delivery.";
    }
    if (/(courier.*name|who.*courier|courier kaun|கூரியர்.*பெயர்)/u.test(normalized)) {
      return "The courier's name is not available in this synthetic record, so I cannot confirm it.";
    }
    return `This is a scripted synthetic demo response. The record lists ${demoCase.product} and the reason "${demoCase.reason}". Ask about the recorded attempt time, or use Take over to try an operator reply.`;
  }

  private message(direction: DemoMessage["direction"], text: string): DemoMessage {
    return { direction, text, createdAt: new Date().toISOString() };
  }

  private copyCase(demoCase: DemoCase): DemoCase {
    return { ...demoCase, messages: demoCase.messages.map((message) => ({ ...message })) };
  }

  private seedCases(): Map<string, DemoCase> {
    return new Map(initialCases.map((demoCase) => [demoCase.id, this.copyCase(demoCase)]));
  }
}
