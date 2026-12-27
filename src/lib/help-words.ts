/**
 * Everyday words for one idea, in the three ways people type them: English, Hindi in English letters and
 * Hindi in Devanagari. The "?" search reads every word of a question and of a video through this list, so
 * "hajri", "हाज़िरी" and "attendance" all find the same video. Spelling is forgiven in help-finder.ts: list a
 * word once in its usual spelling, plus spellings that are really different.
 */
export const HELP_IDEAS: Record<string, string> = {
  // ---- Duty and attendance ----
  attendance: "attendance hajri hajiri haaziri upasthiti muster presenty present absent gairhajir हाजिरी हाजरी उपस्थिति अटेंडेंस मस्टर प्रेजेंट गैरहाजिर अनुपस्थित",
  punch: "punch punchin punchout checkin checkout clockin biometric thumb पंच",
  login: "login signin लॉगिन लॉगइन",
  logout: "logout signout punchout checkout लॉगआउट",
  start: "start begin shuru chalu login punchin शुरू चालू",
  end: "end finish khatam khatm samapt logout punchout खत्म समाप्त",
  duty: "duty shift dyuti पाली ड्यूटी शिफ्ट",
  selfie: "selfie photo picture face camera tasveer चेहरा सेल्फी फोटो कैमरा तस्वीर",
  location: "location gps geofence लोकेशन जीपीएस",
  presence: "presence presencecheck siren alarm उपस्थितिजांच अलार्म",
  overtime: "overtime ot extraduty ओवरटाइम ओटी एक्स्ट्रा",
  weeklyoff: "weeklyoff sunday itwar ravivar वीकलीऑफ रविवार इतवार",
  holiday: "holiday ph festival tyohar tyohaar होलीडे त्योहार",
  leave: "leave chutti chhuti avkash cantcome छुट्टी छुट्टियां अवकाश लीव",
  reliever: "reliever relief badli replacement रिलीवर बदली",
  reopen: "reopen unlock dobara dubara again phirse khol kholna kholo kholein दोबारा दुबारा फिरसे खोल खोलना खोलें खोले रीओपन",
  mark: "mark bharna bharo lagana lagao lagaye lagani lagayen लगाना लगाएं लगाए लगाओ लगानी भरना भरें मार्क",
  scan: "scan scanner paper kagaz kagaj स्कैन कागज",
  card: "card कार्ड",
  compare: "compare match tally tallykarna milana milaan मिलाना मिलान",

  // ---- Pay ----
  salary: "salary pagar tankhwah tankha tankhwa vetan wage payroll pay sailary paisa paise payment majduri वेतन पगार तनख्वाह तनखा सैलरी पेमेंट पेरोल मजदूरी पैसा पैसे",
  payslip: "payslip slip पेस्लिप स्लिप पर्ची parchi",
  less: "less short low wrong incorrect kam galat mistake error galti गलत कम गलती",
  deduct: "deduction deduct cut kata kati kate kaata katauti katoti penalty fine recovery recover कटा कटी कटौती कट जुर्माना",
  advance: "advance loan udhar udhaar peshgi karz emi एडवांस उधार पेशगी कर्ज लोन",
  arrears: "arrear bakaya baki एरियर बकाया बाकी",
  bonus: "bonus incentive allowance bhatta gratuity बोनस भत्ता",
  bank: "bank account ifsc neft khata बैंक खाता अकाउंट",
  pf: "pf epf uan provident पीएफ यूएएन",
  esic: "esic esi ईएसआईसी",
  process: "process run calculate generate make prepare banana banao banaye बनाना बनाएं प्रोसेस",

  // ---- Bills and money ----
  invoice: "invoice bill billing invoce इनवॉइस इन्वॉइस बिल",
  gst: "gst tax igst cgst जीएसटी टैक्स",
  received: "received receive collection tds jama जमा",
  tally: "tally टैली",
  bundle: "bundle statewise combined",
  mis: "mis annexure",
  expense: "expense kharcha kharch reimbursement claim खर्चा खर्च",

  // ---- People ----
  employee: "employee staff worker karmchari karamchari aadmi कर्मचारी एम्प्लॉई आदमी",
  guard: "guard security chowkidar गार्ड चौकीदार",
  add: "add new naya nayi create register jodna jodo jode नया नई जोड़ना जोड़ें जोड़े",
  joining: "join joining joiner onboard onboarding bharti ज्वाइन जॉइनिंग भर्ती",
  rehire: "rehire rejoin rejoining wapasi री-हायर",
  exit: "exit resign resignation offboard offboarding quit terminate istifa istefa chhodna chodna chhod chhor naukrichhodi इस्तीफा छोड़ना छोड़ छोड़ी",
  settlement: "settlement fullfinal hisab hisaab हिसाब",
  document: "document paper dastavej dastavez kagaj aadhaar adhar aadhar pan certificate दस्तावेज आधार पैन डॉक्यूमेंट",
  transfer: "transfer move shift tabadla badalna change ट्रांसफर तबादला",
  edit: "edit change update correct correction badalna badlo badle sudhar sudharna theek thik बदलना बदलें बदले सुधार सुधारना ठीक",
  hidden: "hidden masked sensitive reveal chhupa छुपा",
  profile: "profile प्रोफाइल",
  mobile: "mobile phone number नंबर मोबाइल फोन",

  // ---- Hiring ----
  hiring: "hiring hire recruit recruitment opening vacancy naukri हायरिंग नौकरी",
  applicant: "applicant candidate उम्मीदवार",
  interview: "interview sakshatkar इंटरव्यू साक्षात्कार",
  offer: "offer ऑफर",
  request: "request ask demand mang maang mangna mangwana mangana chahiye मांग मांगना मंगवाना चाहिए",

  // ---- Uniform and stock ----
  uniform: "uniform vardi wardi shirt pant shoe shoes joota joote jute cap belt kapde वर्दी यूनिफॉर्म जूते जूता कपड़े",
  give: "give issue issuance handover dena de do dedo देना दें दे",
  receive: "receive collect lena milna लेना मिलना",
  code: "code otp pin कोड ओटीपी",
  stock: "stock inventory warehouse godown maal स्टॉक गोदाम माल",
  purchase: "purchase po vendor kharid kharidna खरीद खरीदना",
  return: "return wapas vapas lautana लौटाना वापस",

  // ---- Travel and vehicles ----
  travel: "travel trip journey safar yatra km kilometer यात्रा सफर ट्रिप",
  fuel: "fuel petrol diesel cng tel पेट्रोल डीजल फ्यूल तेल",
  vehicle: "vehicle car bike gadi gaadi गाड़ी वाहन",
  driver: "driver chalak ड्राइवर चालक",
  fastag: "fastag toll फास्टैग टोल",
  insurance: "insurance bima बीमा इंश्योरेंस",
  puc: "puc pollution पीयूसी प्रदूषण",
  service: "service servicing repair maramat मरम्मत सर्विस",
  visit: "visit meet radar patrol milne विजिट रडार",
  assign: "assign send deploy post bhejna bhejo bhejna bheje भेजना भेजें भेजे तैनात",

  // ---- Clients and contracts ----
  client: "client customer party grahak ग्राहक क्लाइंट",
  site: "site unit branch साइट यूनिट",
  organisation: "organization organisation company कंपनी",
  contract: "contract theka anubandh कॉन्ट्रैक्ट ठेका अनुबंध",
  rate: "rate rates structure daam दर रेट",
  revise: "revise revision increase badhana badhao badhna बढ़ाना बढ़ाएं",
  agreement: "agreement signed समझौता एग्रीमेंट",
  renew: "renew renewal expire expiry naveenikaran रिन्यू",
  prospect: "prospect lead enquiry",
  proposal: "proposal quotation quote",
  deal: "deal",

  // ---- Office ----
  approve: "approve approval sanction manjoor manjur manzoori अप्रूव अप्रूवल मंजूर मंजूरी",
  reject: "reject decline refuse sendback नामंजूर रिजेक्ट",
  submit: "submit जमा सबमिट",
  upload: "upload attach dalna daalna अपलोड डालना",
  export: "export download print excel pdf nikalna nikale डाउनलोड प्रिंट निकालना",
  delete: "delete remove cancel hatana hatao हटाना हटाएं डिलीट",
  see: "see view check find search dekhna dekhe dekhen dekho dhundhna kahan देखना देखें देखे ढूंढना कहां",
  name: "name naam नाम",
  report: "report summary dashboard रिपोर्ट डैशबोर्ड",
  task: "task todo टास्क",
  legal: "legal case court hearing mukadma mukadama केस कोर्ट मुकदमा सुनवाई",
  compliance: "compliance statutory",
  returnfile: "ecr challan चालान",
  access: "access permission rights ijazat adhikar एक्सेस अनुमति परमिशन",
  notification: "notification notice alert suchna सूचना नोटिफिकेशन",
  asset: "asset laptop property संपत्ति लैपटॉप",
  language: "language bhasha hindi english भाषा हिंदी अंग्रेजी",
  password: "password forgot forget bhul bhool पासवर्ड भूल",
  notreceived: "notreceived pending missing",
  notworking: "notworking stuck fail failed band बंद",
};

/** Small helper words of a question: they say nothing about the topic. Hindi ones in both scripts. */
export const HELP_STOP_WORDS =
  "a an the and or of to in on for with from by at as is are was were be been it its this that these those there here my me mine i we us our you your he his she her they their him them how do does did done can could cant cannot not no dont what why when where which who will would should shall must may please pls want need help problem issue get got getting one some any all also just now then than so if but have has had am into about after before while still wont " +
  "kaise kese kaisa kya kyu kyun kyon kab kaun kon hai hain ho hota hoti hote hoga tha thi the raha rahi rahe gaya gayi gaye nahi nahin nai mat mera meri mere mujhe muje hamara hamari hame apna apni apne uska uski iska iski ka ki ke ko se me mein mai main par pe tak aur ya bhi to toh jo wo woh ye yeh is us kar karo kare karen karein karna karne karni karta karte kiya ki liye lie wala wali wale sakta sakte sakti sir madam bhai ji batao bataye bataiye samajh aa aaya aayi aai ata aata jaa jana chahta chahte " +
  "कैसे कैसा क्या क्यों क्यूं कब कौन है हैं हो होता होती होगा था थी रहा रही रहे गया गई गए नहीं नही मत मेरा मेरी मेरे मुझे हमारा हमारी अपना अपनी अपने उसका उसकी इसका का की के को से में मैं पर तक और या भी तो जो वो वह ये यह इस उस कर करो करें करे करना करने करनी करता किया लिए वाला वाली वाले सकता सकते सर जी बताओ बताएं आ आया आई जा जाना एक";

/** Words that belong together become one word before the search reads them. */
export const HELP_PHRASES: [from: string, to: string][] = [
  ["log in|sign in|लॉग इन", "login"],
  ["log out|sign out|लॉग आउट", "logout"],
  ["punch in", "punchin"], ["punch out", "punchout"], ["check in", "checkin"], ["check out", "checkout"],
  ["weekly off|week off|w o|वीकली ऑफ|वीक ऑफ", "weeklyoff"],
  ["over time|ओवर टाइम", "overtime"], ["extra duty|एक्स्ट्रा ड्यूटी", "extraduty"],
  ["pay slip|salary slip|सैलरी स्लिप|पे स्लिप", "payslip"],
  ["full and final|full final|f and f|f f|fnf", "fullfinal"],
  ["presence check|surprise check", "presencecheck"],
  ["phir se|fir se|फिर से", "phirse"],
  ["send back|sent back", "sendback"],
  ["hand over", "handover"],
  ["fast tag", "fastag"],
  ["can t come|cant come|cannot come|not coming|nahi aa sakta|nahi aa paunga|nahi aaunga|नहीं आ सकता|नहीं आऊंगा|नहीं आ पाऊंगा", "cantcome"],
  ["not received|not credited|not paid|not come|not got|nahi aaya|nahi aayi|nahi aai|nahi aya|nahi ayi|nahi mila|nahi mili|nahi mile|नहीं आया|नहीं आई|नहीं आयी|नहीं मिला|नहीं मिली", "notreceived"],
  ["not working|not opening|not able|unable to|nahi ho raha|nahi ho rahi|nahi ho rha|nahi chal raha|nahi lag rahi|nahi lag raha|nahi khul raha|nahi dikh raha|नहीं हो रहा|नहीं हो रही|नहीं चल रहा|नहीं लग रही|नहीं लग रहा|नहीं खुल रहा|नहीं दिख रहा", "notworking"],
];

/** Same letters after spelling is evened out, different meaning: kept apart. */
export const HELP_KEEP_APART: Record<string, string> = { kaam: "kaam", "काम": "kaam", hindi: "hindi", "हिंदी": "hindi" };

/** Ideas that turn up in nearly every question; they count for less than the topic itself. */
export const HELP_WEAK_IDEAS = new Set(["notworking", "notreceived", "see", "add", "edit", "mark", "give", "receive", "employee", "guard", "site", "client", "name", "start", "end", "request", "process", "report", "less", "mobile", "card", "submit"]);
