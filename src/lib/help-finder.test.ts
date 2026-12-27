import { describe, expect, it } from "vitest";
import { editDistance, pageModules, searchGuides, stem, usefulGuides, type HelpGuide } from "./help-finder";
import { HELP_IDEAS } from "./help-words";
import { HELP_TOPICS } from "./help-topics";

const v = (id: string, role_key: string, title: string, title_hi: string, search_text = "", more: Partial<HelpGuide> = {}): HelpGuide =>
  ({ id, role_key, title, title_hi, description: null, search_text, platform: "desktop", ...more });
const phone = { platform: "mobile" };

/** A made-up library in the style of the real one: no `problems` written, titles only. */
const library: HelpGuide[] = [
  v("g-login", "guard", "Guard — 01 Log in with your code", "गार्ड — 01 अपने कोड से लॉगिन करें", "open the app type your mobile number last 4 digits", phone),
  v("g-start", "guard", "Guard — 03 Start your duty", "गार्ड — 03 ड्यूटी शुरू करें", "tap start duty selfie location", phone),
  v("g-end", "guard", "Guard — 04 End your duty", "गार्ड — 04 ड्यूटी खत्म करें", "tap end duty", phone),
  v("g-leave", "guard", "Guard — 05 I can't come today", "गार्ड — 05 आज नहीं आ सकता", "pick a reason officer is told", phone),
  v("g-ot", "guard", "Guard — 06 Overtime", "गार्ड — 06 ओवरटाइम", "keep working after the shift", phone),
  v("g-uniform", "guard", "Guard — 07 Ask for new uniform", "गार्ड — 07 नई वर्दी माँगें", "pick size", phone),
  v("g-code", "guard", "Guard — 08 Receive uniform: show your code", "गार्ड — 08 वर्दी लें: अपना कोड दिखाएँ", "", phone),
  v("g-presence", "guard", "Guard — 10 Presence check", "गार्ड — 10 उपस्थिति जाँच", "phone rings selfie", phone),
  v("g-see", "guard", "Guard — 11 Check your attendance", "गार्ड — 11 अपनी हाज़िरी देखें", "present days this month", phone),
  v("g-slip", "guard", "Guard — 12 See your payslip", "गार्ड — 12 अपनी सैलरी स्लिप देखें", "net pay deductions", phone),
  v("fo-mark", "field_officer", "Field Officer — 02 Mark attendance", "फ़ील्ड ऑफ़िसर — 02 हाज़िरी लगाएँ", "day by day P A WO", phone),
  v("fo-send", "field_officer", "Field Officer — 04 Send a guard to another site", "फ़ील्ड ऑफ़िसर — 04 गार्ड को दूसरी साइट पर भेजें", "assign", phone),
  v("fo-travel", "field_officer", "Field Officer — 06 Travel and fuel", "फ़ील्ड ऑफ़िसर — 06 यात्रा और पेट्रोल", "km claim", phone),
  v("a-mark", "attendance", "Attendance — 01 Mark attendance", "अटेंडेंस — 01 हाज़िरी लगाएँ", "open the site sheet"),
  v("a-scan", "attendance", "Attendance — 02 Scan a paper sheet", "अटेंडेंस — 02 कागज़ की शीट स्कैन करें", "upload file open camera"),
  v("a-approve", "attendance", "Attendance — 03 Submit and approve", "अटेंडेंस — 03 जमा और मंज़ूर करें", ""),
  v("a-reopen", "attendance", "Attendance — 04 Reopen an approved sheet", "अटेंडेंस — 04 मंज़ूर शीट दोबारा खोलें", "reason leadership"),
  v("a-compare", "attendance", "Attendance — 05 Compare with the client card", "अटेंडेंस — 05 क्लाइंट कार्ड से मिलान", ""),
  v("p-run", "payroll", "Payroll — 01 Process monthly salary", "पेरोल — 01 महीने की सैलरी बनाएँ", "run payroll of a site"),
  v("p-less", "payroll", "Payroll — 02 Why a salary is less", "पेरोल — 02 सैलरी कम क्यों है", "deductions days"),
  v("p-advance", "payroll", "Payroll — 03 Advances and deductions", "पेरोल — 03 एडवांस और कटौती", "installments"),
  v("p-bank", "payroll", "Payroll — 04 Bank payment file", "पेरोल — 04 बैंक पेमेंट फ़ाइल", "neft"),
  v("i-make", "finance", "Invoice — 01 Generate a final invoice", "इनवॉइस — 01 फ़ाइनल बिल बनाएँ", "tax invoice"),
  v("i-pay", "finance", "Invoice — 02 Record a payment received", "इनवॉइस — 02 मिला हुआ पेमेंट लिखें", "tds"),
  v("i-tally", "finance", "Invoice — 03 Export to Tally", "इनवॉइस — 03 टैली में भेजें", "voucher"),
  v("i-reopen", "finance", "Invoice — 04 Reopen an invoice", "इनवॉइस — 04 इनवॉइस दोबारा खोलें", ""),
  v("e-add", "hr", "Employees — 01 Add a new guard", "कर्मचारी — 01 नया गार्ड जोड़ें", "photo aadhaar bank"),
  v("e-exit", "hr", "Employees — 02 Exit and full and final settlement", "कर्मचारी — 02 नौकरी छोड़ना और हिसाब", "uniform return"),
  v("e-bank", "hr", "Employees — 03 Change bank details", "कर्मचारी — 03 बैंक खाता बदलें", "approval"),
  v("e-docs", "hr", "Employees — 04 Upload documents", "कर्मचारी — 04 दस्तावेज़ अपलोड करें", "pan aadhaar"),
  v("r-open", "recruitment", "Recruitment — 01 Open a vacancy", "भर्ती — 01 नई जगह खोलें", ""),
  v("r-int", "recruitment", "Recruitment — 02 Schedule an interview", "भर्ती — 02 इंटरव्यू रखें", ""),
  v("c-rate", "contracts", "Contracts — 01 Revise a rate", "कॉन्ट्रैक्ट — 01 रेट बदलें", "effective date arrears"),
  v("c-agree", "contracts", "Contracts — 02 Upload the signed agreement", "कॉन्ट्रैक्ट — 02 एग्रीमेंट अपलोड करें", ""),
  v("t-fuel", "transport", "Transport — 01 Record fuel and other expenses", "ट्रांसपोर्ट — 01 पेट्रोल और खर्च लिखें", "bill photo"),
  v("t-claims", "transport", "Transport — 02 Approve and pay back driver claims", "ट्रांसपोर्ट — 02 ड्राइवर का खर्च मंज़ूर करें", ""),
  v("t-fastag", "transport", "Transport — 03 FASTag recharge", "ट्रांसपोर्ट — 03 फ़ास्टैग रिचार्ज", ""),
  v("u-give", "inventory", "Inventory — 01 Give uniform to a guard", "इन्वेंटरी — 01 गार्ड को वर्दी दें", ""),
  v("u-stock", "inventory", "Inventory — 02 Check the stock", "इन्वेंटरी — 02 स्टॉक देखें", ""),
  v("l-case", "legal", "Legal — 01 Add a court case", "लीगल — 01 कोर्ट केस जोड़ें", "hearing date"),
  v("cc-access", "control_center", "Control Center — 01 Give a person access", "कंट्रोल सेंटर — 01 किसी को एक्सेस दें", ""),
];
const first = (q: string, ctx = {}) => searchGuides(q, library, ctx).matches[0]?.guide.id;

describe("finds the right video for a problem", () => {
  it.each([
    // English
    ["attendance reopen", "a-reopen"],
    ["reopen attendance", "a-reopen"],
    ["I want to change attendance after approval", "a-reopen"],
    ["salary is less this month", "p-less"],
    ["make the bill of a client", "i-make"],
    ["client paid the bill", "i-pay"],
    ["send invoices to tally", "i-tally"],
    ["guard left the job", "e-exit"],
    ["petrol bill photo", "t-fuel"],
    ["my shoes are torn", "g-uniform"],
    ["client gave a new rate", "c-rate"],
    ["a person cannot see a page", "cc-access"],
    ["next hearing date", "l-case"],
    // Spelling mistakes
    ["atendence reopn", "a-reopen"],
    ["genrate invoce", "i-make"],
    ["stok kitna bacha hai", "u-stock"],
    ["unifrom for a gaurd", "u-give"],
    ["bank acount chnage", "e-bank"],
    ["intervew", "r-int"],
    // Hindi in English letters
    ["salary kam aayi", "p-less"],
    ["pagar kam mili", "p-less"],
    ["punch nahi ho raha", "g-start"],
    ["haziri dobara kholna hai", "a-reopen"],
    ["guard ki hajri lagani hai", "fo-mark", { device: "mobile" }],
    ["aaj chhutti chahiye", "g-leave"],
    ["wardi chahiye", "g-uniform"],
    ["naya gard jodna hai", "e-add"],
    ["guard ne naukri chhod di", "e-exit"],
    ["advance chahiye", "p-advance"],
    ["duty khatam kaise kare", "g-end"],
    ["dusri site par guard bhejna hai", "fo-send"],
    ["driver ka kharcha manzoor karna hai", "t-claims"],
    ["kagaz ki sheet upload karni hai", "a-scan"],
    ["login nahi ho raha", "g-login"],
    ["meri hajri kitni hai", "g-see"],
    // Hindi
    ["सैलरी कम आई", "p-less"],
    ["हाज़िरी दोबारा खोलनी है", "a-reopen"],
    ["हाजिरी नहीं लग रही", "g-start"],
    ["वर्दी चाहिए", "g-uniform"],
    ["छुट्टी चाहिए", "g-leave"],
    ["नया गार्ड जोड़ना है", "e-add"],
    ["बिल बनाना है", "i-make"],
    ["पेट्रोल का बिल डालना है", "t-fuel"],
    ["बैंक खाता बदलना है", "e-bank"],
    ["कोड नहीं आया", "g-login"],
  ] as [string, string, object?][])("%s → %s", (query, id, ctx) => {
    expect(first(query, ctx)).toBe(id);
  });

  it("answers while the word is still being typed", () => {
    expect(searchGuides("atten", library).matches.map((m) => m.guide.id)).toContain("a-mark");
    expect(first("fas")).toBe("t-fastag");
    expect(first("intervi")).toBe("r-int");
  });

  it("does not care about word order", () => {
    expect(first("stock check")).toBe(first("check stock"));
  });
});

describe("why a video is shown", () => {
  it("quotes the problem it solves, in the writing the person used", () => {
    expect(searchGuides("salary kam aayi", library).matches[0].reason).toEqual({ kind: "problem", text: "salary kam aayi" });
    expect(searchGuides("सैलरी कम आई", library).matches[0].reason).toEqual({ kind: "problem", text: "सैलरी कम आई" });
  });
  it("says which word of the title matched", () => {
    expect(searchGuides("scheduling", library).matches[0]).toMatchObject({ guide: { id: "r-int" }, reason: { kind: "title", as: "schedule" } });
  });
  it("uses the problems written on the video itself", () => {
    const own = [...library, v("x", "general", "Radiant — 09 Kiosk", "", "", { problems: ["screen saver will not go away"] })];
    expect(searchGuides("screen saver", own).matches[0]).toMatchObject({ guide: { id: "x" }, reason: { kind: "problem" } });
  });
  it("ranks title over problems over summary over steps", () => {
    const row = (id: string, more: Partial<HelpGuide>) => ({ id, role_key: "general", title: `Lesson ${id}`, description: null, ...more });
    const order = (...guides: HelpGuide[]) => searchGuides("kiosk", guides).matches.map((m) => m.guide.id);
    const title = row("title", { title: "Kiosk" });
    const problem = row("problem", { problems: ["kiosk"] });
    const summary = row("summary", { description: "kiosk" });
    const steps = row("steps", { search_text: "kiosk" });
    expect(order(problem, title)).toEqual(["title", "problem"]);
    expect(order(summary, problem)[0]).toBe("problem");
    expect(order(steps, summary)).toEqual(["summary", "steps"]);
  });
});

describe("the person's page, modules and device", () => {
  it("prefers the film for the device in hand, and keeps the other one", () => {
    const guides = [v("d", "attendance", "Attendance — 01 Mark attendance", ""), v("m", "attendance", "Attendance — 01 Mark attendance", "", "", phone)];
    expect(searchGuides("mark attendance", guides, { device: "mobile" }).matches.map((x) => x.guide.id)).toEqual(["m", "d"]);
    expect(searchGuides("mark attendance", guides, { device: "desktop" }).matches.map((x) => x.guide.id)).toEqual(["d", "m"]);
  });
  it("settles a vague word by the page", () => {
    expect(first("reopen", { path: "/admin/invoice/abc" })).toBe("i-reopen");
    expect(first("reopen", { path: "/admin/attendance" })).toBe("a-reopen");
  });
  it("never lets the page beat the words", () => {
    expect(first("fastag recharge", { path: "/admin/payroll" })).toBe("t-fastag");
  });
  it("puts videos of modules the person cannot open lower", () => {
    expect(first("reopen", { canOpen: (m: string) => m === "invoice" })).toBe("i-reopen");
  });
  it("offers the page's videos before anything is typed", () => {
    const ids = usefulGuides(library, { path: "/admin/payroll/abc", device: "desktop" }, 4).map((h) => h.guide.id);
    expect(ids.every((id) => id.startsWith("p-") || id === "g-slip")).toBe(true);
    const guard = usefulGuides(library, { path: "/admin/employee-dashboard", device: "mobile", department: "guard", canOpen: () => false }, 6);
    expect(guard).toHaveLength(6);
    expect(guard.every((h) => h.guide.role_key === "guard")).toBe(true);
  });
  it("picks the longest address", () => {
    expect(pageModules("/admin/sales/clients/x")).toEqual(["sales_marketing", "contracts"]);
    expect(pageModules("/admin/payroll-manager")).toEqual([]);
  });
});

describe("no dead end", () => {
  it("shows the closest three and everyday topics when nothing answers", () => {
    const r = searchGuides("zebra xylophone", library, { path: "/admin/payroll", device: "desktop" });
    expect(r.matches).toEqual([]);
    expect(r.closest).toHaveLength(3);
    expect(r.useful).toHaveLength(4);
    expect(new Set([...r.closest, ...r.useful].map((h) => h.guide.id)).size).toBe(7);
  });
  it("copes with helper words, signs and an empty library", () => {
    const r = searchGuides("kya kaise", library);
    expect(r.matches.length + r.closest.length).toBeGreaterThan(0);
    expect(searchGuides("???", library).closest).toHaveLength(3);
    expect(searchGuides("salary", [])).toEqual({ matches: [], closest: [], useful: [] });
    expect(searchGuides("  ", library).matches).toEqual([]);
  });
});

describe("words and topics", () => {
  it("stems common endings and counts a swap as one slip", () => {
    expect(stem("approved")).toBe(stem("approve"));
    expect(stem("claims")).toBe("claim");
    expect(editDistance("unifrom", "uniform", 2)).toBe(1);
    expect(editDistance("abc", "xyzabc", 2)).toBe(3);
  });
  it("uses only ideas that exist, and every topic has problems in Hindi or Hindi typed in English", () => {
    for (const topic of HELP_TOPICS) {
      for (const idea of topic.needs.split(/[ |]/)) expect(HELP_IDEAS, `${topic.module}: ${idea}`).toHaveProperty(idea);
      expect(topic.problems.length, topic.needs).toBeGreaterThan(1);
    }
  });
});
