// GSTIN state-code lookup. The first 2 digits of an Indian GSTIN encode the
// state (per the official GST state-code list).
export const GSTIN_STATE_CODES: Record<string, string> = {
  "01": "Jammu & Kashmir",
  "02": "Himachal Pradesh",
  "03": "Punjab",
  "04": "Chandigarh",
  "05": "Uttarakhand",
  "06": "Haryana",
  "07": "Delhi",
  "08": "Rajasthan",
  "09": "Uttar Pradesh",
  "10": "Bihar",
  "11": "Sikkim",
  "12": "Arunachal Pradesh",
  "13": "Nagaland",
  "14": "Manipur",
  "15": "Mizoram",
  "16": "Tripura",
  "17": "Meghalaya",
  "18": "Assam",
  "19": "West Bengal",
  "20": "Jharkhand",
  "21": "Odisha",
  "22": "Chhattisgarh",
  "23": "Madhya Pradesh",
  "24": "Gujarat",
  "25": "Daman & Diu",
  "26": "Dadra & Nagar Haveli and Daman & Diu",
  "27": "Maharashtra",
  "28": "Andhra Pradesh (Old)",
  "29": "Karnataka",
  "30": "Goa",
  "31": "Lakshadweep",
  "32": "Kerala",
  "33": "Tamil Nadu",
  "34": "Puducherry",
  "35": "Andaman & Nicobar Islands",
  "36": "Telangana",
  "37": "Andhra Pradesh",
  "38": "Ladakh",
  "97": "Other Territory",
  "99": "Centre Jurisdiction",
};

export const GSTIN_REGEX =
  /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z]{1}[1-9A-Z]{1}Z[0-9A-Z]{1}$/;

export function gstinStateCode(gstin: string): string {
  const v = (gstin ?? "").trim().toUpperCase();
  return v.length >= 2 ? v.slice(0, 2) : "";
}

export function gstinStateName(gstin: string): string {
  const code = gstinStateCode(gstin);
  return GSTIN_STATE_CODES[code] ?? "";
}

export function isValidGstin(gstin: string): boolean {
  return GSTIN_REGEX.test((gstin ?? "").trim().toUpperCase());
}

/** The client's GST number on a bill: the organisation's number of that state, else the client's own, else any other. */
export function clientGstin(list: { gstin: string | null; state_name?: string | null }[], state: string | null | undefined, own: string | null | undefined): string {
  const key = (state ?? "").trim().toLowerCase();
  const sameState = key ? list.find((g) => (g.state_name ?? "").trim().toLowerCase() === key)?.gstin : null;
  return sameState || (own ?? "").trim() || list.find((g) => g.gstin)?.gstin || "";
}
