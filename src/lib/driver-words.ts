import { useCallback } from "react";
import { useSavedLang } from "@/lib/duty-language";

/** The driver's home screen in simple Hindi, keyed by the English words. A missing line stays English. */
export const DRIVER_HI: Record<string, string> = {
  // the job
  "New duty for you": "आपके लिए नई ड्यूटी",
  "Your transport manager is waiting for your answer.": "ट्रांसपोर्ट मैनेजर आपके जवाब का इंतज़ार कर रहे हैं।",
  "New duty. Can you do it?": "नई ड्यूटी। क्या आप जा सकते हैं?",
  "I can't go": "नहीं जा सकता",
  "I accept": "हाँ, जाऊँगा",
  "Sending…": "भेज रहे हैं…",
  "Your car": "आपकी गाड़ी",
  "In transit with": "रास्ते में",
  Reached: "पहुँच गए",
  "Waiting there": "वहाँ रुके हैं",
  "On the way back": "वापसी में",
  "I have reached": "पहुँच गया",
  "I am waiting": "यहाँ रुका हूँ",
  "Start return": "वापसी शुरू",
  "Complete ride": "काम पूरा",
  "Start ride": "चलना शुरू",
  "Press Start duty first, then drive.": "पहले ड्यूटी शुरू करें, फिर गाड़ी चलाएँ।",
  "No car given yet": "अभी गाड़ी नहीं मिली",
  "Your transport manager gives you the car. You will be told here.": "ट्रांसपोर्ट मैनेजर गाड़ी देंगे। यहीं बता दिया जाएगा।",
  "Drop only": "सिर्फ़ छोड़ना",
  "Round trip": "छोड़कर वापस लाना",
  "Car for the day": "पूरे दिन की गाड़ी",
  Today: "आज",
  Started: "शुरू",
  "Return started": "वापसी शुरू",
  Waiting: "रुके",
  Completed: "पूरा हुआ",
  "Why can't you go?": "आप क्यों नहीं जा सकते?",
  Reason: "वजह लिखें",
  Back: "वापस",
  Start: "शुरू करें",
  Complete: "पूरा करें",
  "Waiting for driver": "जवाब बाकी",
  Accepted: "हाँ कहा",
  "In transit": "रास्ते में",
  Declined: "मना किया",
  Cancelled: "रद्द",
  "Add fuel": "डीज़ल / पेट्रोल डालें",
  // home
  Driver: "ड्राइवर",
  Manager: "मैनेजर",
  "not set": "तय नहीं",
  Call: "फ़ोन करें",
  "Fuel fill-up": "डीज़ल / पेट्रोल",
  FASTag: "फास्टैग",
  "Other expense": "दूसरा खर्च",
  "My trips": "मेरे काम",
  "My expenses": "मेरे खर्च",
  "Waiting for review": "जाँच बाकी",
  "To be paid back": "वापस मिलेंगे",
  "No expenses yet.": "अभी कोई खर्च नहीं।",
  // fuel
  Litres: "लीटर",
  "Amount (₹)": "रकम (₹)",
  "Paid by": "पैसे कैसे दिए",
  "Fuel card": "फ्यूल कार्ड",
  Cash: "नकद",
  "Fuel slip": "पेट्रोल पंप की पर्ची",
  "Meter reading (optional)": "मीटर की रीडिंग (ज़रूरी नहीं)",
  "Odometer (km)": "मीटर (km)",
  Odometer: "मीटर",
  "Other car": "दूसरी गाड़ी",
  Send: "भेजें",
  "Take photo": "फ़ोटो लें",
  "tap to retake": "फिर से लेने के लिए दबाएँ",
};

/** `w("I have reached")`: the driver's words in the language chosen on this phone. */
export function useDriverWords() {
  const lang = useSavedLang();
  const w = useCallback((english: string) => (lang === "hi" ? DRIVER_HI[english] ?? english : english), [lang]);
  return { lang, w };
}
