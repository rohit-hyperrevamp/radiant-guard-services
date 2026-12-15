// Trusted office networks for attendance (see OfficeNetworksSection, attendance_office_networks).

/** "122.170.1.203" or "122.170.1.0/24" — plain IPv4/IPv6 or a CIDR range. */
export function normaliseNetwork(v: string): string | null {
  const s = v.trim();
  const v4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})(\/(\d{1,2}))?$/.exec(s);
  if (v4) {
    if ([1, 2, 3, 4].some((i) => Number(v4[i]) > 255)) return null;
    const bits = v4[6] ? Number(v4[6]) : 32;
    if (bits < 16 || bits > 32) return null; // never a whole provider range
    return `${v4[1]}.${v4[2]}.${v4[3]}.${v4[4]}/${bits}`;
  }
  if (/^[0-9a-f:]+(\/\d{1,3})?$/i.test(s) && s.includes(":")) {
    const [, b] = s.split("/");
    if (b && (Number(b) < 48 || Number(b) > 128)) return null;
    return b ? s : `${s}/128`;
  }
  return null;
}
