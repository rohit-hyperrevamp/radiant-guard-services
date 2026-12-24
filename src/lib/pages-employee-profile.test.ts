import { describe, expect, it } from "vitest";
import { fillOnlyPatch, profileFromPages } from "./pages-employee-profile";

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
});
