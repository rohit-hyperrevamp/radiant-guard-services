import { describe, expect, it } from "vitest";
import { fillOnlyPatch, marksText, profileFromPages } from "./pages-employee-profile";

const pages = {
  personal_details: {
    dob: "1990-05-03T18:30:00.000000Z",
    gender: "male",
    religion: "Hindu",
    marital_status: "Married",
    father_name: "Ram",
  },
  contact_details: {
    alt_mobile_number: "+91 98765 43210",
    present_address: {
      address_line_1: "Flat 1",
      city: "Pune",
      state: "Maharashtra",
      pin_code: "411001",
    },
    permanent_address: {},
  },
  emergency_contact: { name: "Sita", mobile_number: "9000000000", relationship: "Wife" },
  physical: { blood_group: "B+" },
  aadhaar_card: { number: "1234 5678 9012" },
  pan_card: { number: "abcde1234f" },
  bank_accounts: {
    primary: { details: { account_number: "111", ifsc_code: "sbin0000001", bank_name: "SBI" } },
  },
  compliance_components: { epf: { uan_number: "100" }, esic: { esic_number: "200" } },
  family_members: [{ name: "Sita", relationship: "Wife", mobile_number: "9000000000", dob: null }],
};

describe("pages employee profile", () => {
  it("reads Pages fields, India dates and digits", () => {
    const p = profileFromPages(pages);
    expect(p.date_of_birth).toBe("1990-05-04");
    expect(p.alt_mobile).toBe("9876543210");
    expect(p.aadhaar_number).toBe("123456789012");
    expect(p.pan_number).toBe("ABCDE1234F");
    expect(p.bank_ifsc).toBe("SBIN0000001");
  });
  it("fills only empty fields and reports different filled ones", () => {
    const { patch, differs } = fillOnlyPatch(
      {
        aadhaar_number: "999999999999",
        pan_number: "",
        present_city: null,
        physical_health: { blood_group: "O+" },
        compliance: {},
        contacts: [],
        other_info: {},
      },
      profileFromPages(pages),
    );
    expect(patch.aadhaar_number).toBeUndefined();
    expect(differs).toContain("aadhaar_number");
    expect(patch.pan_number).toBe("ABCDE1234F");
    expect(patch.present_city).toBe("Pune");
    expect(patch.physical_health).toBeUndefined();
    expect(patch.compliance).toEqual({ uan: "100", has_uan: true, esic_number: "200" });
    expect((patch.other_info as { father_name: string }).father_name).toBe("Ram");
    expect(patch.contacts).toHaveLength(1);
  });
  it("reads identification marks saved as a list or as text", () => {
    expect([marksText("[]"), marksText('["Mole","Cut"]'), marksText("Mole on chin"), marksText(null), marksText(["A", ""])]).toEqual(["", "Mole, Cut", "Mole on chin", "", "A"]);
  });
  it("never replaces existing family contacts", () => {
    const { patch } = fillOnlyPatch({ contacts: [{ name: "X" }] }, profileFromPages(pages));
    expect(patch.contacts).toBeUndefined();
  });
  it("adds education, work history, languages and police station only when empty", () => {
    const p = profileFromPages({
      personal_details: { gender: "male" },
      police_stations: { permanent: "Test Nagar", present: null },
      languages: ["Hindi", "Marthi", "And"],
      education: [{ id: 7, type: { name: "10th" }, institution: "Test School", year_of_passing: 2001 }, { id: 8 }],
      experiences: [{ id: 9, company_name: "Test Co", designation: "Guard" }],
    });
    expect(p.languages).toEqual(["Hindi", "Marathi"]);
    const { patch } = fillOnlyPatch({ gender: "", languages: ["Marathi"], educations: [], experiences: [] }, p);
    expect(patch.gender).toBe("male");
    expect(patch.permanent_police_station).toBe("Test Nagar");
    expect(patch.languages).toBeUndefined();
    expect(patch.educations).toEqual([{ education_name: "10th", course: "", institution: "Test School", university: "", year_of_passing: "2001", percentage: "" }]);
    expect((patch.experiences as { company_name: string }[])[0].company_name).toBe("Test Co");
  });
  it("fills the extra boxes Pages has (body sizes, PF number, ID cards, second bank) and never replaces ours", () => {
    const p = profileFromPages({
      physical: { chest: "90", waist: "0", shoe: "9", physical_disability_percentage: "0.00", identification_marks: ["Mole on chin", "Cut on hand"] },
      compliance_components: { epf: { epf_number: "PF/1" }, esic: { esic_dispensary_name: "Test Town", previous_esic_number: "300" } },
      ex_service: { is_ex_service_man: true, details: "19 years" },
      vehicles: ["two wheeler"],
      voter_id: { number: "V1" },
      driving_licence: { number: "D1", expiry_date: "2030-01-31" },
      bank_accounts: { secondary: { details: { account_number: "222", ifsc_code: "test0000001", bank_name: "Test Bank", account_holder_name: "A" } } },
      references: [{ type: "friend", name: "R", address: { city: "Pune" } }, { name: null }],
    });
    const { patch } = fillOnlyPatch({ compliance: { pf_number: "OLD" }, other_info: { vehicle_type: "car" }, identification_proofs: [{ type: "Voter ID", number: "KEEP" }] }, p);
    expect(patch.physical_health).toEqual({ chest: "90", shoe: "9", identification_marks: "Mole on chin, Cut on hand" });
    expect(patch.compliance).toEqual({ pf_number: "OLD", esic_dispensary: "Test Town", previous_esic_number: "300" });
    expect(patch.is_ex_service).toBe(true);
    expect(patch.other_info).toEqual({
      vehicle_type: "car", ex_service_details: "19 years",
      second_bank: { holder: "A", account_number: "222", ifsc: "TEST0000001", bank: "Test Bank" },
    });
    expect((patch.identification_proofs as { number: string }[]).map((x) => x.number)).toEqual(["KEEP", "D1"]);
    expect(patch.references).toEqual([{ name: "R", relation_type: "friend", mobile: "", email: "", address: "Pune" }]);
  });
});
