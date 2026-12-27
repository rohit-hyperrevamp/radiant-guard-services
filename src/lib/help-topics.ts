/**
 * Common problems of each module, in everyday words (English, Hindi in English letters, Hindi). A video takes
 * the problems of a topic when its title talks about that topic (`needs`), so a new video is found by its
 * problem even before anybody writes problems for it. A video's own `problems` column comes on top of these.
 *
 * `needs`: ideas from HELP_IDEAS that the title must have; "a|b" = either one.
 * `everyday`: offered first when nothing is typed yet.
 */
export type HelpTopic = { module: string; needs: string; everyday?: boolean; problems: string[] };

const t = (module: string, needs: string, problems: string[], everyday = false): HelpTopic => ({ module, needs, problems, everyday });

export const HELP_TOPICS: HelpTopic[] = [
  // ---- Signing in ----
  t("login", "login code|mobile|password", ["login code not received", "I forgot my code", "cannot open the app", "otp nahi aaya", "code bhul gaya", "login nahi ho raha", "कोड नहीं आया", "लॉगिन नहीं हो रहा"], true),
  t("login", "mobile edit", ["my phone number changed", "new sim card", "mera number badal gaya", "मेरा मोबाइल नंबर बदल गया"]),
  t("profile", "language", ["change the app to hindi", "app hindi me karna hai", "ऐप हिंदी में करना है"]),

  // ---- My own duty ----
  t("my_attendance", "start|punch duty|punch|attendance", ["punch in not working", "how to start my duty", "my attendance is not marked", "punch nahi ho raha", "hajri nahi lag rahi", "duty shuru kaise kare", "हाज़िरी नहीं लग रही", "ड्यूटी शुरू कैसे करें"], true),
  t("my_attendance", "end|punch duty|punch|attendance", ["how to log out after duty", "forgot to end my duty", "duty khatam kaise kare", "logout karna bhul gaya", "ड्यूटी खत्म कैसे करें"], true),
  t("my_attendance", "location", ["app says I am outside the site", "location is wrong", "location nahi aa rahi", "site se door bata raha hai", "लोकेशन नहीं आ रही"]),
  t("my_attendance", "selfie", ["selfie not taken", "camera not opening", "selfie nahi ho rahi", "camera nahi khul raha", "सेल्फी नहीं हो रही"]),
  t("my_attendance", "leave", ["I cannot come today", "I need leave", "aaj chutti chahiye", "aaj nahi aaunga", "छुट्टी चाहिए", "आज नहीं आ पाऊंगा"], true),
  t("my_attendance", "overtime", ["overtime not counted", "how is overtime counted", "ot nahi mila", "ओवरटाइम नहीं मिला"]),
  t("my_attendance", "see attendance", ["how many days am I present", "my attendance is wrong", "meri hajri kitni hai", "hajri kam dikh rahi hai", "मेरी हाज़िरी कितनी है"], true),
  t("my_attendance", "presence", ["phone rang and asked for a selfie", "missed the presence check", "phone me alarm baja", "अलार्म बजा सेल्फी मांगी"]),
  t("my_attendance", "reliever", ["my reliever has not come", "badli wala nahi aaya", "रिलीवर नहीं आया"]),
  t("my_attendance", "duty site", ["I got a duty at another site", "accept or refuse a new duty", "dusri site par duty lagi", "दूसरी साइट पर ड्यूटी लगी"]),

  // ---- Attendance sheet ----
  t("attendance", "mark attendance", ["fill the attendance of my guards", "attendance bharna hai", "guard ki hajri lagani hai", "गार्ड की हाज़िरी लगानी है"], true),
  t("attendance", "scan", ["attendance from a paper sheet", "photo of the muster", "upload the attendance sheet", "kagaz ki sheet upload karni hai", "शीट की फोटो से हाज़िरी"], true),
  t("attendance", "attendance reopen", ["attendance is locked", "change attendance after approval", "attendance dobara kholna hai", "approve ho gaya ab badalna hai", "हाज़िरी दोबारा खोलनी है"], true),
  t("attendance", "attendance approve|submit", ["send attendance for approval", "attendance pending for approval", "attendance approve karna hai", "हाज़िरी मंज़ूर करनी है"], true),
  t("attendance", "attendance edit", ["wrong attendance marked", "correct a wrong day", "galat hajri lag gayi", "hajri theek karni hai", "गलत हाज़िरी लग गई"]),
  t("attendance", "compare", ["our total does not match the client sheet", "client sheet se hajri nahi mil rahi", "क्लाइंट की शीट से मिलान"]),
  t("attendance", "name", ["wrong person on the sheet", "name does not match the id", "naam galat aa raha hai", "नाम गलत आ रहा है"]),
  t("attendance", "attendance add", ["guard is not on the sheet", "guard missing in attendance", "sheet me guard ka naam nahi hai", "शीट में गार्ड का नाम नहीं है"]),
  t("attendance", "attendance export", ["print the attendance sheet", "attendance excel download", "attendance print nikalna hai"]),
  t("attendance", "weeklyoff|holiday|overtime attendance|mark", ["how to mark weekly off", "sunday duty as overtime", "holiday ka paisa", "weekly off me duty ki", "वीकली ऑफ में ड्यूटी की"]),

  // ---- Payroll ----
  t("payroll", "salary process", ["make the salary of a site", "how to run payroll", "salary banani hai", "pagar kaise banaye", "सैलरी बनानी है"], true),
  t("payroll", "salary|payslip less|see|deduct", ["salary is less this month", "why is my salary short", "salary kam aayi", "pagar kam mili", "paise kyu kate", "सैलरी कम आई", "तनख्वाह कम मिली"], true),
  t("payroll", "payslip", ["where is my payslip", "download the salary slip", "salary slip kahan milegi", "सैलरी स्लिप कहां मिलेगी"], true),
  t("payroll", "salary reopen", ["payroll is locked", "correct the salary after processing", "payroll dobara kholna hai", "salary dobara banani hai", "पेरोल दोबारा खोलना है"]),
  t("payroll", "arrears", ["old salary difference not paid", "arrears of the new rate", "purana bakaya nahi mila", "एरियर नहीं मिला"]),
  t("payroll", "advance|deduct", ["give an advance to a guard", "recover an advance from salary", "advance chahiye", "uniform ka paisa kata", "एडवांस चाहिए", "पैसे क्यों कटे"]),
  t("payroll", "bonus", ["bonus not received", "add an allowance or incentive", "bonus kab milega", "बोनस कब मिलेगा"]),
  t("payroll", "bank salary", ["salary not received in the bank", "make the bank payment file", "salary nahi aayi", "bank me paisa nahi aaya", "सैलरी नहीं आई"], true),
  t("payroll", "pf|esic", ["pf is not deducted", "esic number missing", "pf ka paisa", "पीएफ नहीं कटा"]),
  t("payroll", "salary approve", ["payroll waiting for approval", "salary approve karni hai"]),

  // ---- Invoice ----
  t("invoice", "invoice process|add|give", ["make the bill of a client", "generate the final invoice", "bill banana hai", "client ka bill kaise banaye", "बिल बनाना है"], true),
  t("invoice", "invoice reopen", ["wrong invoice was generated", "invoice is locked", "bill dobara banana hai", "invoice reopen kaise kare", "बिल दोबारा बनाना है"], true),
  t("invoice", "invoice received|salary", ["client paid the bill", "record a payment and tds", "client ka payment aaya", "क्लाइंट का पेमेंट आया"], true),
  t("invoice", "tally", ["send invoices to tally", "tally me entry karni hai", "tally export nahi ho raha", "टैली में एंट्री"], true),
  t("invoice", "mis", ["mis file for the client", "client ko mis bhejna hai"]),
  t("invoice", "invoice upload", ["attach the real invoice", "asli bill upload karna hai"]),
  t("invoice", "invoice compare|less", ["invoice amount is wrong", "bill is less than the contract", "bill kam ban raha hai", "बिल कम बन रहा है"]),
  t("invoice", "gst", ["wrong gst on the bill", "igst or cgst", "gst galat lag raha hai", "जीएसटी गलत है"]),
  t("invoice", "invoice bundle|organisation", ["one bill for many sites", "sab site ka ek bill"]),

  // ---- Employees ----
  t("employees", "add|joining employee|guard", ["add a new guard", "register a new employee", "naya guard jodna hai", "naye aadmi ki entry", "नया गार्ड जोड़ना है"], true),
  t("employees", "edit employee|guard|bank|mobile|document", ["change bank account number", "correct the date of birth", "bank account badalna hai", "mobile number galat hai", "बैंक खाता बदलना है"], true),
  t("employees", "transfer employee|guard|site", ["move a guard to another site", "guard ki site badalni hai", "गार्ड की साइट बदलनी है"]),
  t("employees", "exit|settlement", ["guard left the job", "full and final settlement", "guard ne naukri chhod di", "resign dena hai", "गार्ड ने नौकरी छोड़ दी", "हिसाब करना है"], true),
  t("employees", "rehire", ["old guard wants to join again", "purana guard wapas aana chahta hai", "पुराना गार्ड वापस आया"]),
  t("employees", "document", ["documents are missing", "upload aadhaar and pan", "aadhar card upload karna hai", "document reject ho gaya", "आधार कार्ड अपलोड करना है"], true),
  t("employees", "hidden", ["cannot see the aadhaar number", "bank number is hidden", "account number chhupa hua hai"]),

  // ---- Hiring ----
  t("recruitment", "hiring|driver request", ["I need more people in my team", "ask hr for a new driver", "mujhe naya aadmi chahiye", "नया आदमी चाहिए"], true),
  t("recruitment", "hiring", ["open a new vacancy", "naukri ki vacancy dalni hai", "नौकरी की जगह खाली है"], true),
  t("recruitment", "applicant", ["add a person who applied", "candidate ki entry karni hai", "refer a person for a job"]),
  t("recruitment", "interview", ["fix an interview date", "interview ka result dalna hai", "इंटरव्यू रखना है"]),
  t("recruitment", "offer|joining approve|offer", ["offer waiting for approval", "joining approve nahi hui", "जॉइनिंग मंज़ूर नहीं हुई"]),

  // ---- Clients, contracts and sales ----
  t("contracts", "contract see|client", ["where is the client contract", "contract kahan dekhe", "कॉन्ट्रैक्ट कहां देखें"], true),
  t("contracts", "rate revise|edit", ["client gave a new rate", "increase the rate from a date", "rate badhana hai", "naya rate dalna hai", "रेट बढ़ाना है"], true),
  t("contracts", "agreement", ["upload the signed agreement", "agreement upload karna hai", "एग्रीमेंट अपलोड करना है"]),
  t("contracts", "contract renew", ["contract has expired", "contract khatam ho gaya", "कॉन्ट्रैक्ट खत्म हो गया"], true),
  t("contracts", "salary rate|contract", ["what the client pays and what the guard gets", "salary structure is missing", "guard ka rate kahan set kare"]),
  t("sales_marketing", "prospect", ["add a new enquiry", "new client lead", "naya client jodna hai", "नया क्लाइंट जोड़ना है"], true),
  t("sales_marketing", "proposal", ["send a quotation to a client", "quotation bhejna hai", "कोटेशन भेजना है"], true),
  t("sales_marketing", "deal", ["client said yes what next", "send a deal to leadership", "deal pakki ho gayi"], true),
  t("organizations", "organisation|client add|edit", ["change the billing address of a client", "client ka address badalna hai", "क्लाइंट का पता बदलना है"], true),

  // ---- Transport ----
  t("vehicles", "fuel|expense", ["enter a petrol bill", "fuel bill photo", "petrol ka bill dalna hai", "diesel ka paisa", "पेट्रोल का बिल डालना है"], true),
  t("vehicles", "expense|driver approve|salary", ["driver claim is not approved", "pay back a driver", "driver ka kharcha approve karna hai", "खर्चा मंज़ूर करना है"], true),
  t("vehicles", "travel", ["book a vehicle for a trip", "start and end a trip", "gadi book karni hai", "गाड़ी बुक करनी है"], true),
  t("vehicles", "fastag", ["fastag balance is low", "recharge the toll tag", "fastag recharge karna hai", "टोल का पैसा"]),
  t("vehicles", "insurance", ["vehicle insurance is expiring", "gadi ka bima khatam", "गाड़ी का बीमा"]),
  t("vehicles", "puc", ["pollution certificate expired", "puc khatam ho gaya", "पीयूसी खत्म"]),
  t("vehicles", "service", ["vehicle needs repair", "gadi ki servicing", "गाड़ी की सर्विस"]),

  // ---- Uniform ----
  t("my_inventory", "request uniform", ["I need a new uniform", "my shoes are torn", "vardi chahiye", "joote fat gaye", "वर्दी चाहिए", "जूते फट गए"], true),
  t("my_inventory", "code uniform", ["show my code to get the uniform", "vardi lene ka code", "वर्दी लेने का कोड"], true),
  t("inventory", "give uniform", ["give uniform to a guard", "guard ko vardi deni hai", "गार्ड को वर्दी देनी है"], true),
  t("inventory", "return uniform", ["take back the uniform", "vardi wapas leni hai", "वर्दी वापस लेनी है"]),
  t("inventory", "stock", ["how much stock is left", "stock is short", "stock kitna bacha hai", "स्टॉक कितना बचा है"], true),
  t("inventory", "stock|uniform transfer", ["send stock to a branch", "stock branch me bhejna hai"]),
  t("inventory", "purchase", ["order new uniforms from a vendor", "vendor ko order dena hai"], true),

  // ---- Field work ----
  t("field_sense", "visit", ["mark a client visit", "client se milne gaya", "site visit kaise dale", "साइट विज़िट कैसे डालें"], true),
  t("field_sense", "travel|fuel", ["my travel km are wrong", "get petrol money for site visits", "km kam aa rahe hai", "petrol ka paisa kaise milega", "किलोमीटर कम आ रहे हैं"], true),
  t("field_sense", "assign", ["guard is short at a site", "send a guard to another site", "guard kam hai site par", "dusri site par guard bhejna hai", "गार्ड को दूसरी साइट पर भेजना है"], true),
  t("field_sense", "location attendance|edit", ["set the site location", "change the punch distance", "site ki location set karni hai"]),

  // ---- Office work ----
  t("tasks", "task", ["give work to someone", "finish a task", "kaam dena hai", "task complete kaise kare", "काम देना है"], true),
  t("approvals", "approve", ["what is waiting for my approval", "approve or send back a request", "approval kahan hai", "मंज़ूरी कहां है"], true),
  t("legal_cases", "legal", ["add a court case", "next hearing date", "case ki agli tarikh", "केस की अगली तारीख"], true),
  t("compliance", "compliance|returnfile|pf|esic", ["make the ecr file", "pf challan", "statutory forms and registers", "pf ka challan banana hai"], true),
  t("assets", "asset", ["give a laptop to an employee", "company property and loans", "laptop dena hai", "लैपटॉप देना है"], true),
  t("control_center", "access", ["a person cannot see a page", "give access to a page", "page nahi khul raha", "access dena hai", "पेज नहीं खुल रहा"], true),
  t("control_center", "holiday", ["add a public holiday", "holiday list banani hai"]),
  t("dashboard", "report", ["what does the dashboard show", "dashboard ka number samajh nahi aata", "डैशबोर्ड समझना है"], true),
  t("notification_center", "notification", ["notifications are not coming", "notification nahi aa rahe", "नोटिफिकेशन नहीं आ रहे"]),
];

/** Pages → the modules whose videos are offered there. The longest matching address wins. */
export const HELP_PAGES: [path: string, modules: string[]][] = [
  ["/admin/employee-dashboard", ["my_attendance", "my_inventory", "profile"]],
  ["/admin/my-attendance", ["my_attendance"]],
  ["/admin/my-inventory", ["my_inventory"]],
  ["/admin/profile", ["profile", "employees"]],
  ["/admin/field-dashboard", ["field_sense", "attendance", "my_attendance"]],
  ["/admin/field-sense", ["field_sense"]],
  ["/admin/field-sense/attendance-rules", ["field_sense", "my_attendance"]],
  ["/admin/dashboard", ["dashboard"]],
  ["/admin/morning-brief", ["dashboard"]],
  ["/admin/live-staff", ["attendance", "my_attendance"]],
  ["/admin/attendance", ["attendance"]],
  ["/admin/payroll", ["payroll"]],
  ["/admin/additions", ["payroll"]],
  ["/admin/deductions", ["payroll"]],
  ["/admin/invoice", ["invoice"]],
  ["/admin/employees", ["employees"]],
  ["/admin/candidates", ["employees"]],
  ["/admin/hr/joiners", ["employees", "recruitment"]],
  ["/admin/hr/recruitment", ["recruitment"]],
  ["/admin/contracts", ["contracts"]],
  ["/admin/sales", ["sales_marketing"]],
  ["/admin/sales/clients", ["sales_marketing", "contracts"]],
  ["/admin/customers", ["organizations"]],
  ["/admin/vehicles", ["vehicles"]],
  ["/admin/inventory", ["inventory"]],
  ["/admin/assets", ["assets"]],
  ["/admin/cases", ["legal_cases"]],
  ["/admin/compliance", ["compliance"]],
  ["/admin/tasks", ["tasks"]],
  ["/admin/approvals", ["approvals"]],
  ["/admin/notifications", ["notification_center"]],
  ["/admin/control-center", ["control_center"]],
  ["/admin/rbac", ["control_center"]],
  ["/admin/workflow-manager", ["control_center", "approvals"]],
];

/** Everyone has these, whatever Access Control says. */
export const HELP_OPEN_TO_ALL = new Set(["login", "my_attendance", "my_inventory", "profile", "training", "tasks", "approvals", "notification_center", "dashboard"]);

/**
 * Department of a video → the modules it can be about, its main one first. Used only while `module_key` is
 * blank; a department not listed here (leadership, general) may be about anything.
 */
export const HELP_ROLE_MODULES: Record<string, string[]> = {
  guard: ["my_attendance", "my_inventory", "login", "profile", "payroll", "employees", "notification_center", "tasks"],
  field_officer: ["field_sense", "attendance", "inventory", "employees", "my_attendance", "login", "profile", "tasks", "recruitment"],
  hr: ["employees", "payroll", "recruitment", "approvals", "compliance", "profile"],
  hr_executive: ["employees", "payroll", "recruitment", "approvals", "compliance", "profile"],
  payroll: ["payroll", "compliance"],
  recruitment: ["recruitment", "employees"],
  attendance: ["attendance"],
  contracts: ["contracts", "organizations", "sales_marketing"],
  finance: ["invoice", "payroll", "contracts", "assets"],
  accounts: ["invoice", "payroll", "contracts", "assets"],
  inventory: ["inventory"],
  transport: ["vehicles", "recruitment"],
  legal: ["legal_cases"],
  control_center: ["control_center", "approvals", "login", "notification_center"],
};
