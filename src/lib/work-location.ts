export type WorkPerson = { id: string; full_name: string; employee_code: string | null; kind: 'field_officer' | 'guard' | 'driver' | 'staff'; present: boolean; check_in_at: string | null; check_out_at: string | null; lat: number | null; lng: number | null; accuracy: number | null; located_at: string | null; location_source: 'check_in' | 'telemetry'; unit_name: string | null;
  /** Transport map only: the driver's trip for the day (work_map_people transport mode). */
  trip_id?: string | null; trip_status?: string | null; trip_from?: string | null; trip_to?: string | null; trip_purpose?: string | null; trip_purpose_kind?: string | null; trip_start?: string | null; vehicle_number?: string | null;
  trip_assigned_at?: string | null; trip_accepted_at?: string | null; trip_started_at?: string | null; trip_completed_at?: string | null; trip_reason?: string | null; mobile?: string | null };
export type WorkPeople = { total: number; present: number; onDuty: number; rows: WorkPerson[] };
export function indiaDate(now = new Date()) { return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit' }).format(now); }
/** Phones of guards report every 3 minutes, of drivers and field officers more often (duty_track_pace). */
export function locationFreshness(person: Pick<WorkPerson,'located_at'|'location_source'> & { kind?: WorkPerson['kind'] }, now = Date.now()) {
  if (!person.located_at) return 'unavailable';
  if (person.location_source === 'check_in') return 'check_in';
  return now - new Date(person.located_at).getTime() <= (person.kind === 'guard' ? 480_000 : 120_000) ? 'recent' : 'stale';
}
export function trackingEligible(role: string | null, designation: string) { return role === 'field_officer' || (role === 'transport' && /\bdriver\b/i.test(designation)); }
export function usableLocationFix(timestamp: number, accuracy: number | null, now = Date.now()) { return Number.isFinite(timestamp) && now - timestamp <= 60_000 && timestamp <= now + 5_000 && accuracy != null && accuracy >= 0 && accuracy <= 100; }
export function validWorkCoordinates(lat: number | null, lng: number | null) {
  return lat != null && lng != null && Number.isFinite(Number(lat)) && Number.isFinite(Number(lng)) && Math.abs(Number(lat)) <= 90 && Math.abs(Number(lng)) <= 180;
}
export function previousIndiaDate(date = indiaDate()) {
  const value = new Date(`${date}T12:00:00Z`); value.setUTCDate(value.getUTCDate() - 1);
  return value.toISOString().slice(0, 10);
}