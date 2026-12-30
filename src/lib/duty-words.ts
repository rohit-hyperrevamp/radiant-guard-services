/**
 * Every word of the duty screens guards and field officers see — English and simple everyday Hindi side by
 * side (duty card, start / end reminders, new duty, presence check). `{name}` is filled in by `dutyText`.
 * Change a sentence here only; `duty-words.test.ts` checks that each one has its Hindi and the same blanks.
 */
export type DutyLang = "en" | "hi";
type Words = Record<DutyLang, string>;

export const DUTY_WORDS = {
  // ---- Actions ----
  startDuty: { en: "Start duty", hi: "ड्यूटी शुरू करें" },
  endDuty: { en: "End duty", hi: "ड्यूटी खत्म करें" },
  endDutyNow: { en: "End duty now", hi: "अभी ड्यूटी खत्म करें" },
  stillWorkingYes: { en: "Yes, I'm still working", hi: "हाँ, काम अभी जारी है" },
  cantComeToday: { en: "I can't come today", hi: "आज आना नहीं हो पाएगा" },
  notNow: { en: "Not now", hi: "अभी नहीं" },
  back: { en: "Back", hi: "वापस" },
  send: { en: "Send", hi: "भेजें" },
  okay: { en: "Okay", hi: "ठीक है" },
  gotIt: { en: "Got it", hi: "समझ गए" },
  thanks: { en: "Thanks", hi: "धन्यवाद" },
  done: { en: "Done", hi: "ठीक है" },
  close: { en: "Close", hi: "बंद करें" },
  cancel: { en: "Cancel", hi: "रद्द करें" },
  keepWorking: { en: "Keep working", hi: "काम जारी रखें" },

  // ---- Reliever has not come ----
  relieverNotCome: { en: "My reliever has not come", hi: "मेरी जगह वाला गार्ड नहीं आया" },
  relieverCame: { en: "My reliever has come", hi: "मेरी जगह वाला गार्ड आ गया" },
  relieverHelp: { en: "Your duty time is over? Tap and your officer will know.", hi: "ड्यूटी का समय पूरा हो गया? दबाएँ, आपके ऑफिसर को खबर मिल जाएगी।" },
  relieverTold: { en: "Told: {names}. You have waited {time}.", hi: "{names} को बता दिया। आप {time} से रुके हैं।" },
  relieverNobodyTold: { en: "Nobody could be told in the app. Please call your officer. You have waited {time}.", hi: "ऐप में किसी को खबर नहीं हो पाई। कृपया अपने ऑफिसर को फ़ोन करें। आप {time} से रुके हैं।" },

  // ---- Duty card ----
  today: { en: "Today", hi: "आज" },
  myAttendance: { en: "My attendance", hi: "मेरी हाज़िरी" },
  checkInApp: { en: "Biometric and GPS check.", hi: "फिंगरप्रिंट या चेहरे की और GPS की जाँच होगी।" },
  checkOnWeb: {
    en: "GPS check. Biometric is available in the app.",
    hi: "GPS की जाँच होगी। फिंगरप्रिंट या चेहरे की जाँच ऐप में है।",
  },
  completed: { en: "Completed", hi: "पूरी हुई" },
  onDuty: { en: "On duty", hi: "ड्यूटी पर" },
  notMarked: { en: "Not marked", hi: "हाज़िरी नहीं लगी" },
  dutyStarted: { en: "Duty started", hi: "ड्यूटी शुरू हुई" },
  dutyStartedYesterday: { en: "Duty started · yesterday", hi: "ड्यूटी शुरू हुई · बीते कल" },
  dutyEnded: { en: "Duty ended", hi: "ड्यूटी खत्म हुई" },
  hours: { en: "Hours", hi: "घंटे" },
  overtimePlus: { en: "+{time} overtime", hi: "+{time} ओवरटाइम" },
  sameLocation: { en: "Same location · in → out is {distance}", hi: "एक ही जगह · शुरू और खत्म में {distance} का फ़र्क" },
  locationDeviation: {
    en: "Location deviation · in → out is {distance}",
    hi: "जगह अलग है · शुरू और खत्म में {distance} का फ़र्क",
  },
  assignedUnit: { en: "Your site", hi: "आपकी साइट" },
  assignedUnits: { en: "Your sites", hi: "आपकी साइटें" },
  withinMetres: { en: "be within {metres} m", hi: "{metres} मीटर के अंदर" },
  noCoordinates: { en: "No coordinates set", hi: "साइट की लोकेशन अभी सेव नहीं है" },
  locationUncertain: { en: "Location uncertain", hi: "लोकेशन साफ़ नहीं है" },
  distanceAway: { en: "{distance} away", hi: "{distance} दूर" },
  live: { en: "LIVE", hi: "लाइव" },
  waiting: { en: "waiting…", hi: "इंतज़ार…" },
  secondsAgo: { en: "{n}s ago", hi: "{n} सेकंड पहले" },
  minutesAgo: { en: "{n}m ago", hi: "{n} मिनट पहले" },
  batteryUnknown: { en: "Battery n/a", hi: "बैटरी पता नहीं" },
  networkUnknown: { en: "Network n/a", hi: "नेटवर्क पता नहीं" },
  viewLiveLocation: { en: "View live location", hi: "लाइव लोकेशन देखें" },
  locationUnavailable: {
    en: "Location is not available on this device — attendance needs GPS.",
    hi: "इस फ़ोन में लोकेशन नहीं मिल रही है — हाज़िरी के लिए GPS ज़रूरी है।",
  },
  locationOff: {
    en: "Location (GPS) is off. Attendance cannot be marked until you turn it on.",
    hi: "लोकेशन (GPS) बंद है। इसे चालू किए बिना हाज़िरी नहीं लगेगी।",
  },
  turnOnGps: { en: "Turn on GPS", hi: "GPS चालू करें" },
  recordedToday: { en: "Attendance recorded for today · {time}", hi: "आज की हाज़िरी लग गई · {time}" },
  recordedTodayOt: {
    en: "Attendance recorded for today · {time} · {overtime} overtime",
    hi: "आज की हाज़िरी लग गई · {time} · {overtime} ओवरटाइम",
  },

  // ---- Timer in the top bar ----
  workTimer: { en: "Work timer {time}", hi: "काम का समय {time}" },
  workDayComplete: { en: "Work day complete, {time}", hi: "आज का काम पूरा, {time}" },
  workingToday: { en: "Working today", hi: "आज का काम" },
  shiftEnds: { en: "{hours}h shift ends", hi: "{hours} घंटे की ड्यूटी खत्म" },
  fullTimer: { en: "Full timer", hi: "पूरा समय" },
  compactTimer: { en: "Compact timer", hi: "छोटा समय" },
  notStartedToday: { en: "You have not started duty today.", hi: "आपने आज ड्यूटी शुरू नहीं की है।" },

  // ---- Start reminder ----
  startsInMinutes: { en: "Your duty starts in {n} min", hi: "आपकी ड्यूटी {n} मिनट में शुरू होगी" },
  reachPost: { en: "Reach your post and start duty on time", hi: "अपनी जगह पहुँचें और समय पर ड्यूटी शुरू करें" },
  timeToStart: { en: "Time to start your day", hi: "काम शुरू करने का समय" },
  startsNow: { en: "Your duty starts now", hi: "आपकी ड्यूटी अब शुरू होती है" },
  startedAgo: { en: "Your duty started {time} ago", hi: "आपकी ड्यूटी का समय {time} पहले शुरू हो गया" },
  startTime: { en: "Start time", hi: "शुरू का समय" },
  status: { en: "Status", hi: "स्थिति" },
  now: { en: "Now", hi: "अभी" },
  minutesLate: { en: "{n} min late", hi: "{n} मिनट देर" },
  whyCantCome: { en: "Why can't you come today?", hi: "आज क्यों नहीं आ पाएँगे?" },
  anythingElse: { en: "Anything else (optional)", hi: "और कुछ बताना हो तो लिखें (ज़रूरी नहीं)" },
  officerWillCall: {
    en: "Your field officer gets this and will call you. If they ask you to work, start duty from this app.",
    hi: "यह आपके फ़ील्ड ऑफ़िसर को जाएगा और वे आपको फ़ोन करेंगे। अगर वे काम पर बुलाएँ, तो इसी ऐप से ड्यूटी शुरू करें।",
  },
  absenceTold: { en: "Told: {names}. They will call you.", hi: "{names} को बता दिया गया है। वे आपको कॉल करेंगे।" },
  absenceNobodyTold: {
    en: "Saved, but nobody could be told in the app. Please call your office.",
    hi: "सेव हो गया, पर ऐप में किसी को बताया नहीं जा सका। कृपया अपने ऑफ़िस को कॉल करें।",
  },
  sentToOfficer: {
    en: "Sent to your field officer — they will call you",
    hi: "आपके फ़ील्ड ऑफ़िसर को भेज दिया — वे आपको फ़ोन करेंगे",
  },

  // ---- Duty-over reminder ----
  stillWorkingTitle: { en: "Are you still working?", hi: "क्या आप अभी भी काम पर हैं?" },
  shiftComplete: {
    en: "Your {hours}-hour shift is complete — you have worked {worked}. Time after the shift counts as overtime.",
    hi: "आपकी {hours} घंटे की ड्यूटी पूरी हो गई — आपने {worked} काम किया। इसके बाद का समय ओवरटाइम माना जाएगा।",
  },
  shiftCompleteOt: {
    en: "Your {hours}-hour shift is complete — you have worked {worked}. Time after the shift counts as overtime ({overtime}).",
    hi: "आपकी {hours} घंटे की ड्यूटी पूरी हो गई — आपने {worked} काम किया। इसके बाद का समय ओवरटाइम माना जाएगा ({overtime})।",
  },

  dutyTimeOver: { en: "Your duty time is over", hi: "आपकी ड्यूटी का समय पूरा हो गया" },
  dutyTimeOverText: {
    en: "Your {hours}-hour duty is complete — you have worked {worked}. Please end your duty now. OT counts only when your officer sends you an OT duty.",
    hi: "आपकी {hours} घंटे की ड्यूटी पूरी हो गई — आपने {worked} काम किया। कृपया अभी ड्यूटी खत्म करें। ओवरटाइम तभी गिना जाएगा जब आपके ऑफिसर आपको ओवरटाइम ड्यूटी भेजें।",
  },

  // ---- OT duty sent by the officer ----
  otDuty: { en: "OT duty", hi: "ओवरटाइम ड्यूटी" },
  otWhen: { en: "From {from}, {hours} hours", hi: "{from} से, {hours} घंटे" },
  otStart: { en: "Start OT duty", hi: "ओवरटाइम ड्यूटी शुरू करें" },
  otEnd: { en: "End OT duty", hi: "ओवरटाइम ड्यूटी खत्म करें" },
  otStartAsk: { en: "Start OT duty now?", hi: "अभी ओवरटाइम ड्यूटी शुरू करें?" },
  otEndAsk: { en: "End OT duty now?", hi: "अभी ओवरटाइम ड्यूटी खत्म करें?" },
  otOpensAt: { en: "You can start it from {time}.", hi: "इसे {time} से शुरू कर सकते हैं।" },
  otEndNormalFirst: { en: "End your normal duty first. Then you can start this OT duty.", hi: "पहले अपनी सामान्य ड्यूटी खत्म करें। फिर यह ओवरटाइम ड्यूटी शुरू कर सकते हैं।" },
  otDone: { en: "OT duty finished. You worked {time}.", hi: "ओवरटाइम ड्यूटी पूरी हो गई। आपने {time} काम किया।" },

  // ---- Start / end confirmation ----
  startNowAsk: { en: "Start duty now?", hi: "अभी ड्यूटी शुरू करें?" },
  endNowAsk: { en: "End duty now?", hi: "अभी ड्यूटी खत्म करें?" },
  startNowText: {
    en: "{time} · {place}. Today is marked P now; end duty when your work is over.",
    hi: "{time} · {place}. आज की हाज़िरी P लग जाएगी; काम पूरा होने पर ड्यूटी खत्म करें।",
  },
  endNowText: { en: "{time} · {place}. This ends your work day.", hi: "{time} · {place}. इससे आज का काम खत्म हो जाएगा।" },
  endAndMark: { en: "End duty — mark {code}", hi: "ड्यूटी खत्म करें — {code} लगेगा" },
  notCompleteTitle: { en: "Your duty is not complete yet", hi: "आपकी ड्यूटी अभी पूरी नहीं हुई है" },
  notCompleteHalf: {
    en: "Work {left} more to complete your {hours}-hour duty. If you end duty now, today will be marked HD (half day).",
    hi: "{hours} घंटे की ड्यूटी पूरी करने के लिए {left} और काम करें। अभी खत्म करने पर आज HD (आधा दिन) लगेगा।",
  },
  notCompleteAbsent: {
    en: "Work {left} more to complete your {hours}-hour duty. If you end duty now, today will be marked A (absent) — less than half the duty is done.",
    hi: "{hours} घंटे की ड्यूटी पूरी करने के लिए {left} और काम करें। अभी खत्म करने पर आज A (गैरहाज़िर) लगेगा — आधी ड्यूटी भी नहीं हुई है।",
  },
  couldNotStart: { en: "Could not start duty", hi: "ड्यूटी शुरू नहीं हो पाई" },
  couldNotEnd: { en: "Could not end duty", hi: "ड्यूटी खत्म नहीं हो पाई" },
  startNotDone: { en: "Starting duty could not be completed.", hi: "ड्यूटी शुरू नहीं हो पाई। फिर से कोशिश करें।" },
  endNotDone: { en: "Ending duty could not be completed.", hi: "ड्यूटी खत्म नहीं हो पाई। फिर से कोशिश करें।" },
  currentLocation: { en: "Current GPS location", hi: "अभी की GPS लोकेशन" },
  noSiteMapped: {
    en: "No site is mapped to you for attendance. Ask your admin to map your site.",
    hi: "हाज़िरी के लिए आपकी कोई साइट नहीं जुड़ी है। अपने ऑफ़िस से साइट जोड़ने को कहें।",
  },
  noInternet: {
    en: "No internet on your phone. Nothing was saved — turn on mobile data or Wi-Fi, then try again.",
    hi: "फ़ोन में इंटरनेट नहीं है। कुछ भी सेव नहीं हुआ — मोबाइल डेटा या वाई-फ़ाई चालू करें, फिर दोबारा कोशिश करें।",
  },
  trackTitle: { en: "Your location during duty", hi: "ड्यूटी के दौरान आपकी लोकेशन" },
  trackBody: {
    en: "From Start duty to End duty, Radiant shares your live location with your manager, also when the phone is locked or another app is open. A notification stays on the whole time. It stops when you end duty.",
    hi: "ड्यूटी शुरू करने से खत्म करने तक, Radiant आपकी लाइव लोकेशन आपके मैनेजर को दिखाता है, फ़ोन लॉक होने या दूसरा ऐप खुला होने पर भी। पूरे समय एक सूचना दिखती रहती है। ड्यूटी खत्म करते ही यह बंद हो जाता है।",
  },
  batteryTitle: { en: "Keep Radiant running", hi: "Radiant को चालू रहने दें" },
  batteryBody: {
    en: "This phone may close Radiant to save battery. In the next list, find Radiant Guard and choose Don't optimise (or Allow).",
    hi: "यह फ़ोन बैटरी बचाने के लिए Radiant को बंद कर सकता है। अगली सूची में Radiant Guard ढूँढें और Don't optimise (या Allow) चुनें।",
  },
  batteryYes: { en: "Open the list", hi: "सूची खोलें" },
  batteryNo: { en: "Later", hi: "बाद में" },
  rideOpenTitle: { en: "Complete your ride first", hi: "पहले अपनी राइड पूरी करें" },
  rideOpenBody: {
    en: "Your ride is still open. Have you reached and finished?",
    hi: "आपकी राइड अभी चालू है। क्या आप पहुँच गए और काम पूरा हो गया?",
  },
  rideOpenYes: { en: "Complete ride and end duty", hi: "राइड पूरी करें और ड्यूटी खत्म करें" },
  rideOpenNo: { en: "Not yet", hi: "अभी नहीं" },
  closeVisitFirst: {
    en: "Complete your active client visit before ending duty.",
    hi: "ड्यूटी खत्म करने से पहले अपनी चालू क्लाइंट विज़िट पूरी करें।",
  },
  notPrecise: {
    en: "Your device's location is not precise enough to confirm you are at {place} (reported accuracy ±{accuracy}m). Enable precise location and retry, or use your phone with GPS on. The office limit remains {limit}m.",
    hi: "फ़ोन की लोकेशन साफ़ नहीं है, इसलिए पक्का नहीं हो रहा कि आप {place} पर हैं (±{accuracy} मीटर का फ़र्क)। सही (Precise) लोकेशन चालू करके फिर कोशिश करें। सीमा {limit} मीटर ही है।",
  },
  tooFar: {
    en: "Your device reports {distance} from {place} (accuracy ±{accuracy}m). You must be within {limit}m. If you are already there, enable precise location and retry or use your phone with GPS on.",
    hi: "आपका फ़ोन {place} से {distance} दूर दिखा रहा है (±{accuracy} मीटर का फ़र्क)। आपको {limit} मीटर के अंदर होना चाहिए। अगर आप वहीं हैं, तो सही (Precise) लोकेशन चालू करके फिर कोशिश करें।",
  },
  selectUnit: { en: "Select unit", hi: "साइट चुनें" },
  whereStarting: { en: "Where are you starting duty?", hi: "आप कहाँ ड्यूटी शुरू कर रहे हैं?" },
  pickUnit: {
    en: "Pick your unit. You must be within {metres}m of it.",
    hi: "अपनी साइट चुनें। आपको साइट से {metres} मीटर के अंदर होना चाहिए।",
  },
  pickUnitNear: {
    en: "Pick your unit. You must be close to it.",
    hi: "अपनी साइट चुनें। आपको साइट के पास होना चाहिए।",
  },
  primary: { en: "Main site", hi: "मुख्य साइट" },
  extraDuty: { en: "Extra duty", hi: "एक्स्ट्रा ड्यूटी" },
  setsLocation: { en: "Sets location", hi: "लोकेशन सेव होगी" },

  // ---- Welcome and thank-you screens ----
  goodMorning: { en: "Good morning", hi: "सुप्रभात" },
  goodAfternoon: { en: "Good afternoon", hi: "नमस्ते" },
  goodEvening: { en: "Good evening", hi: "शुभ संध्या" },
  welcomeToDuty: { en: "Welcome to your duty", hi: "ड्यूटी पर आपका स्वागत है" },
  dutyEndsAt: { en: "{hours}h duty ends", hi: "{hours} घंटे की ड्यूटी खत्म" },
  cheer1: {
    en: "Every shift you do keeps someone safe. Have a great day!",
    hi: "आपकी हर ड्यूटी किसी को सुरक्षित रखती है। आपका दिन अच्छा रहे!",
  },
  cheer2: {
    en: "Stay alert, stay proud — you are the first line of trust.",
    hi: "सतर्क रहें, गर्व से रहें — लोग सबसे पहले आप पर भरोसा करते हैं।",
  },
  cheer3: {
    en: "A great day starts with you showing up. Well done!",
    hi: "आपके आने से ही दिन अच्छा शुरू होता है। शाबाश!",
  },
  cheer4: {
    en: "Your discipline is your strength. Make today count.",
    hi: "अनुशासन ही आपकी ताकत है। आज का दिन अच्छा बनाएँ।",
  },
  haveGreatDay: { en: "Have a great day!", hi: "आपका दिन अच्छा रहे!" },
  haveGreatDayName: { en: "Have a great day, {name}!", hi: "{name}, आपका दिन अच्छा रहे!" },
  dutyStartedAt: { en: "Duty started at {time}", hi: "ड्यूटी {time} पर शुरू हुई" },
  dutyComplete: { en: "Duty complete", hi: "ड्यूटी पूरी" },
  congratulations: { en: "Congratulations", hi: "बधाई हो" },
  seeYouTomorrow: { en: "See you tomorrow", hi: "कल मिलते हैं" },
  halfDayLine: {
    en: "Today counts as a half day. Rest well and come back strong.",
    hi: "आज आधा दिन माना जाएगा। आराम करें और कल फिर आएँ।",
  },
  shortDutyLine: {
    en: "Today's duty was short. Talk to your officer or manager if something is wrong.",
    hi: "आज की ड्यूटी कम रही। कोई परेशानी हो तो अपने ऑफ़िसर या मैनेजर से बात करें।",
  },
  doubleDutyLine: {
    en: "Double duty today — you are a champion! {duties} duties done. 🏆",
    hi: "आज डबल ड्यूटी — आप चैंपियन हैं! {duties} ड्यूटी पूरी। 🏆",
  },
  extraDutyLine: {
    en: "You went the extra mile — +{duties} duty overtime. Superstar! 🌟",
    hi: "आपने बढ़कर काम किया — +{duties} ड्यूटी ओवरटाइम। शानदार! 🌟",
  },
  extraHoursLine: {
    en: "Extra {hours}h on top of your duty — thank you for going beyond! 💪",
    hi: "ड्यूटी के बाद {hours} घंटे और काम किया — बहुत धन्यवाद! 💪",
  },
  dutyCompleteLine: { en: "Duty complete. Great job — keep it up! 👏", hi: "ड्यूटी पूरी। बहुत अच्छा काम — ऐसे ही करते रहें! 👏" },
  cameIn: { en: "Came in", hi: "आने का समय" },
  wentOut: { en: "Went out", hi: "जाने का समय" },
  worked: { en: "Worked", hi: "काम किया" },
  dutiesToday: { en: "Duties today", hi: "आज की ड्यूटी" },
  overtimeToday: { en: "+{time} overtime today", hi: "आज +{time} ओवरटाइम" },
  keepItUp: { en: "Keep it up", hi: "ऐसे ही करते रहें" },
  thankYouTitle: { en: "Thank you for today", hi: "आज के काम के लिए धन्यवाद" },
  workedLine: { en: "You worked {time}. Great job.", hi: "आपने {time} काम किया। बहुत अच्छा।" },
  workedLineOt: {
    en: "You worked {time} (including {overtime} overtime). Great job.",
    hi: "आपने {time} काम किया (इसमें {overtime} ओवरटाइम है)। बहुत अच्छा।",
  },

  // ---- New duty ----
  newDutyTitle: { en: "New duty assigned!", hi: "आपको नई ड्यूटी मिली है!" },
  allSetTitle: { en: "You're all set!", hi: "सब तैयार है!" },
  yourDutyTitle: { en: "Your duty", hi: "आपकी ड्यूटी" },
  assignedLead: { en: "You are assigned to a new unit for {dates}.", hi: "आपको नई साइट पर भेजा गया है: {dates}." },
  acceptedLead: {
    en: "Your field officer has been told. Find this duty any time under My duties.",
    hi: "आपके फ़ील्ड ऑफ़िसर को बता दिया गया है। यह ड्यूटी 'मेरी ड्यूटी' में कभी भी देखें।",
  },
  myDuties: { en: "My duties", hi: "मेरी ड्यूटी" },
  answer: { en: "Answer", hi: "जवाब दें" },
  accepted: { en: "Accepted", hi: "मंज़ूर" },
  reportTo: { en: "Report to", hi: "यहाँ पहुँचें" },
  fromTime: { en: "from {time}", hi: "{time} से" },
  days: { en: "{n} days", hi: "{n} दिन" },
  date: { en: "Date", hi: "तारीख" },
  shift: { en: "Shift", hi: "शिफ्ट" },
  hourDuty: { en: "{hours}-hour duty", hi: "{hours} घंटे की ड्यूटी" },
  hoursShort: { en: "{hours} h", hi: "{hours} घंटे" },
  workAs: { en: "Work as", hi: "काम" },
  site: { en: "Site", hi: "साइट" },
  address: { en: "Address", hi: "पता" },
  sentBy: { en: "Sent by", hi: "भेजने वाले" },
  yourFieldOfficer: { en: "Your field officer", hi: "आपके फ़ील्ड ऑफ़िसर" },
  directions: { en: "Directions", hi: "रास्ता देखें" },
  whyCantGo: { en: "Why can't you go?", hi: "आप क्यों नहीं जा पाएँगे?" },
  noteForOfficer: {
    en: "Anything else for your field officer (optional)",
    hi: "फ़ील्ड ऑफ़िसर को और कुछ बताना हो तो लिखें (ज़रूरी नहीं)",
  },
  decline: { en: "Decline", hi: "मना करें" },
  acceptDuty: { en: "Accept duty", hi: "ड्यूटी मंज़ूर करें" },
  remindLater: { en: "Remind me later", hi: "बाद में याद दिलाएँ" },
  sentBack: { en: "Sent back to your field officer", hi: "आपके फ़ील्ड ऑफ़िसर को वापस भेज दिया" },

  // ---- Presence check ----
  presenceCheck: { en: "Presence check", hi: "मौजूदगी की जाँच" },
  presenceAsk: {
    en: "Take a full photo in uniform now at {place}. Your location is saved with it.",
    hi: "{place} पर अभी पूरी वर्दी में अपनी पूरी फोटो लें। साथ में आपकी लोकेशन भी सेव होगी।",
  },
  yourSite: { en: "your site", hi: "अपनी साइट" },
  answerBefore: { en: "Answer before {time}", hi: "{time} से पहले जवाब दें" },
  saving: { en: "Saving…", hi: "सेव हो रहा है…" },
  takeSelfie: { en: "Take photo now", hi: "अभी फोटो लें" },
  checkInNow: { en: "Check in now", hi: "अभी हाज़िरी दें" },
  silence: { en: "Stop the sound for 1 minute", hi: "1 मिनट के लिए आवाज़ बंद करें" },
  mustAnswer: { en: "It rings until you answer.", hi: "जवाब देने तक घंटी बजती रहेगी।" },
  overtimeCheck: { en: "Overtime", hi: "ओवरटाइम" },
  bodyPhotoTitle: { en: "Stand back", hi: "थोड़ा पीछे खड़े हों" },
  bodyPhotoHint: { en: "Full uniform, cap to shoes", hi: "पूरी वर्दी, टोपी से जूते तक" },
  bodyPhotoCheck: { en: "Is your whole body in the photo?", hi: "क्या फोटो में आप पूरे दिख रहे हैं?" },
  bodyPhotoCheckHint: { en: "Cap and shoes must be seen", hi: "टोपी और जूते दिखने चाहिए" },
  takePhoto: { en: "Take photo", hi: "फोटो लें" },
  openCamera: { en: "Open camera", hi: "कैमरा खोलें" },
  takeNow: { en: "Take now", hi: "अभी लें" },
  takeAgain: { en: "Take again", hi: "फिर से लें" },
  sendPhoto: { en: "Send photo", hi: "फोटो भेजें" },
  turnCamera: { en: "Turn the camera", hi: "कैमरा बदलें" },
  photoNeeded: {
    en: "The photo is not taken yet. The check stays open until you send it.",
    hi: "फोटो अभी नहीं ली गई। फोटो भेजने तक जाँच खुली रहेगी।",
  },
  ringLockedTitle: { en: "Let checks ring on a locked phone", hi: "फ़ोन बंद स्क्रीन पर भी घंटी बजने दें" },
  ringLockedBody: {
    en: "Tap Allow and switch it on for Radiant Guard, so you never miss a check.",
    hi: "अनुमति दें दबाएँ और Radiant Guard के लिए चालू करें, ताकि कोई जाँच न छूटे।",
  },
  allow: { en: "Allow", hi: "अनुमति दें" },
  myChecks: { en: "My checks this month", hi: "इस महीने मेरी जाँच" },
  checksGood: { en: "{good} of {all} good", hi: "{all} में से {good} सही" },
  checksMissed: { en: "Missed", hi: "छूटी" },
  checksAway: { en: "Away from site", hi: "साइट से दूर" },
  checksUniform: { en: "Uniform not proper", hi: "वर्दी ठीक नहीं" },
  checksShaven: { en: "Not shaven", hi: "दाढ़ी नहीं बनाई" },
  presenceConfirmed: { en: "Presence confirmed", hi: "मौजूदगी पक्की हुई" },
  presenceOutside: { en: "Saved — outside the site", hi: "सेव हुआ — साइट से बाहर" },
  presenceThanks: { en: "Thank you — presence confirmed.", hi: "धन्यवाद — आपकी मौजूदगी पक्की हो गई।" },
  presenceThanksAt: {
    en: "Thank you — presence confirmed at {place}.",
    hi: "धन्यवाद — {place} पर आपकी मौजूदगी पक्की हो गई।",
  },
  presenceFar: {
    en: "Saved, but you are {distance} m from {place} (limit {limit} m). Your supervisor will see this.",
    hi: "सेव हो गया, लेकिन आप {place} से {distance} मीटर दूर हैं (सीमा {limit} मीटर)। आपके सुपरवाइज़र यह देखेंगे।",
  },
  presenceFailed: {
    en: "Could not save the presence check. Try again.",
    hi: "मौजूदगी सेव नहीं हो पाई। फिर से कोशिश करें।",
  },

  // ---- My attendance: days to check ----
  daysToCheck: { en: "Days to check", hi: "इन दिनों की हाज़िरी जाँचें" },
  daysToCheckHelp: {
    en: "Ask your field officer about these days now, before the month closes.",
    hi: "महीना बंद होने से पहले, अपने फ़ील्ड ऑफ़िसर से इन दिनों के बारे में पूछें।",
  },
  dayNotEnded: { en: "Duty was not ended", hi: "ड्यूटी खत्म नहीं की गई" },
  dayNotCounted: { en: "You did duty, but it is not marked present", hi: "आपने ड्यूटी की, पर हाज़िरी नहीं लगी" },

  // ---- Phone menu and home of guards ----
  home: { en: "Home", hi: "होम" },
  uniform: { en: "Uniform", hi: "वर्दी" },
  attendance: { en: "Attendance", hi: "हाज़िरी" },
  training: { en: "Training", hi: "ट्रेनिंग" },
  myBrief: { en: "Brief", hi: "आज की बात" },
  help: { en: "Help", hi: "मदद" },
  latestUpdates: { en: "Latest updates", hi: "नई सूचनाएँ" },
  latestUpdatesHint: { en: "Also on the bell at the top", hi: "ऊपर घंटी पर भी मिलती हैं" },
  people: { en: "People", hi: "साथी" },
  peopleHint: { en: "Birthdays and work anniversaries", hi: "जन्मदिन और काम की सालगिरह" },
  presentThisMonth: { en: "Present this month", hi: "इस महीने हाज़िर" },
  present: { en: "Present", hi: "हाज़िर" },
  absent: { en: "Absent", hi: "गैरहाज़िर" },
  leave: { en: "Leave", hi: "छुट्टी" },
  off: { en: "Off", hi: "साप्ताहिक छुट्टी" },
  late: { en: "Late", hi: "देर से" },
  notMarkedDay: { en: "Not marked", hi: "नहीं लगी" },
  halfDay: { en: "Half day", hi: "आधा दिन" },
  ofMarkedDays: { en: "{pct}% of marked days", hi: "लगी हुई हाज़िरी का {pct}%" },
  noDaysMarked: { en: "No days marked yet", hi: "अभी कोई हाज़िरी नहीं लगी" },
  piecesWithMe: { en: "Uniform with me", hi: "मेरे पास वर्दी" },
  mySite: { en: "My site and team", hi: "मेरी साइट और साथी" },
  mySiteHint: { en: "Sites, extra duty, people at my site", hi: "साइटें, एक्स्ट्रा ड्यूटी, साइट के साथी" },
  myOfficer: { en: "My officer", hi: "मेरे ऑफ़िसर" },
  call: { en: "Call", hi: "फ़ोन करें" },
  notAssigned: { en: "Not assigned yet.", hi: "अभी तय नहीं है।" },
  openMap: { en: "Open map", hi: "नक्शा खोलें" },
  cantComeSent: { en: "You told us you can't come today", hi: "आपने बता दिया है कि आज नहीं आ पाएँगे" },
  myPending: { en: "My pending", hi: "मेरे बाकी काम" },
  urgent: { en: "{n} urgent", hi: "{n} ज़रूरी" },
  nothingPending: { en: "Nothing pending", hi: "कोई काम बाकी नहीं" },
  myDocuments: { en: "My documents", hi: "मेरे कागज़ात" },
  unreadNotice: { en: "{n} unread notice", hi: "{n} नई सूचना" },
  unreadNotices: { en: "{n} unread notices", hi: "{n} नई सूचनाएँ" },
  open: { en: "Open", hi: "खोलें" },

  // ---- My attendance: the month ----
  daysTitle: { en: "Days", hi: "दिन" },
  daysHint: { en: "Tap a day to see its photos and locations.", hi: "फ़ोटो और जगह देखने के लिए दिन दबाएँ।" },
  noHours: { en: "No hours", hi: "समय नहीं है" },
  notEnded: { en: "Not ended", hi: "खत्म नहीं की" },
  loading: { en: "Loading…", hi: "खुल रहा है…" },
  noDaysYet: { en: "No days yet this month.", hi: "इस महीने अभी कोई दिन नहीं।" },
  lateAndWorked: { en: "{n} late · {time} worked", hi: "{n} दिन देर · {time} काम" },
  workedTime: { en: "{time} worked", hi: "{time} काम" },
  overtime: { en: "Overtime", hi: "ओवरटाइम" },

  // ---- My documents card ----
  documentsAndDetails: { en: "Your documents & details", hi: "आपके कागज़ात और जानकारी" },
  toSend: { en: "{n} to send", hi: "{n} भेजने हैं" },
  toSendBy: { en: "{n} to send · by {date}", hi: "{n} भेजने हैं · {date} तक" },
  withHr: { en: "With HR for verification", hi: "HR जाँच कर रहा है" },
  allVerified: { en: "All verified", hi: "सब जाँच लिए गए" },
  toRedo: { en: "{n} to redo", hi: "{n} फिर से भेजें" },
  needed: { en: "{n} needed", hi: "{n} चाहिए" },
  nWithHr: { en: "{n} with HR", hi: "{n} HR के पास" },
  nVerified: { en: "{n} verified", hi: "{n} जाँचे गए" },
  verified: { en: "verified", hi: "जाँचे गए" },
  verifiedByHr: { en: "items verified by HR", hi: "HR ने जाँच लिए" },
  sendNow: { en: "Send now ({n})", hi: "अभी भेजें ({n})" },
  viewChecklist: { en: "View list", hi: "सूची देखें" },

  // ---- My uniform ----
  myUniform: { en: "My uniform", hi: "मेरी वर्दी" },
  nothingYet: { en: "You have nothing yet.", hi: "अभी आपके पास कुछ नहीं है।" },
  askUniform: { en: "Ask for new uniform", hi: "नई वर्दी माँगें" },
  myRequests: { en: "My requests", hi: "मेरी माँग" },
  noRequests: { en: "You have not asked for anything.", hi: "आपने अभी कुछ नहीं माँगा है।" },
  history: { en: "History", hi: "पुराना हिसाब" },
  nothing: { en: "Nothing yet.", hi: "अभी कुछ नहीं।" },
  received: { en: "Received", hi: "मिला" },
  returned: { en: "Returned", hi: "लौटाया" },
  collected: { en: "Collected", hi: "वापस लिया गया" },
  size: { en: "Size {size}", hi: "साइज़ {size}" },
  waitingForCode: { en: "Waiting for my code", hi: "मेरे कोड का इंतज़ार" },
  openRequests: { en: "My open requests", hi: "मेरी चालू माँग" },
  needsCode: { en: "{name} needs your code", hi: "{name} को आपका कोड चाहिए" },
  yourOfficer: { en: "Your officer", hi: "आपके ऑफ़िसर" },
  tellCode: { en: "Tell this code to {name}:", hi: "यह कोड {name} को बताएँ:" },
  worksFor: { en: "Works for {time}", hi: "{time} तक चलेगा" },
  showCode: { en: "Show my code", hi: "मेरा कोड दिखाएँ" },
  newCode: { en: "Get a new code", hi: "नया कोड लें" },
  codeExpired: { en: "The code expired. Tap to get a new one.", hi: "कोड का समय खत्म हो गया। नया कोड लेने के लिए दबाएँ।" },
} as const satisfies Record<string, Words>;

export type DutyKey = keyof typeof DUTY_WORDS;

/** Choices are saved in English whatever the screen shows; this is only how they read in Hindi. */
export const DUTY_CHOICES_HI: Record<string, string> = {
  "Not feeling well": "तबीयत ठीक नहीं है",
  "Family emergency": "घर में ज़रूरी काम / परेशानी",
  "Personal work": "निजी काम",
  "Travel / no transport": "आने का साधन नहीं है",
  "On leave that day": "उस दिन छुट्टी पर",
  "Already on duty elsewhere": "पहले से दूसरी जगह ड्यूटी है",
  "Too far / no transport": "बहुत दूर है / साधन नहीं है",
  Other: "कोई और कारण",
  Morning: "सुबह",
  General: "जनरल",
  Evening: "शाम",
  Night: "रात",
};
export const dutyChoice = (lang: DutyLang, english: string): string =>
  (lang === "hi" && DUTY_CHOICES_HI[english]) || english;

/** The sentence in the chosen language; a blank with no value stays as `{name}`. */
export function dutyText(lang: DutyLang, key: DutyKey, vars?: Record<string, string | number>): string {
  const text: string = DUTY_WORDS[key][lang];
  if (!vars) return text;
  return text.replace(/\{(\w+)\}/g, (blank, name: string) => (name in vars ? String(vars[name]) : blank));
}
