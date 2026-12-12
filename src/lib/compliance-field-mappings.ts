/** Reviewed first-row/profile targets only. Financial/event columns require explicit evidence. */
export const complianceFieldMappings: Record<string,Record<string,string>> = {
  'compliance-06': {'0:field-1':'name','0:field-2':'father','0:field-4':'designation'},
  'compliance-09': {'0:field-0':'name','0:field-2':'designation'},
  'compliance-10': {'0:field-1':'name','0:field-2':'father','0:field-3':'gender'},
  'compliance-11': {'0:field-1':'name','0:field-3':'designation'},
  'compliance-12': {'0:field-1':'name','0:field-2':'father','0:field-3':'designation'},
  'compliance-13': {'0:field-1':'name','0:field-2':'father','0:field-3':'designation'},
  'compliance-21': {'0:field-1':'name','0:field-2':'father','0:field-3':'designation'},
  'compliance-22': {'0:field-0':'employerName','0:field-1':'employerName','0:field-5':'employeeCode','0:field-8':'gender','0:field-10':'dob','0:field-14':'joining','0:field-15':'designation','0:field-21':'mobile','0:field-22':'uan','0:field-23':'pan','0:field-27':'esic','0:field-28':'aadhaar','0:field-29':'bankAccount','0:field-31':'ifsc','0:field-33':'address','0:field-11':'birthplace','0:field-13':'education','0:field-18':'clientName','0:field-32':'presentAddress'},
  'compliance-27': {'0:field-0':'employerName','0:field-1':'employerName','0:field-4':'employeeCode','0:field-9':'gender','0:field-12':'dob','0:field-16':'joining','0:field-17':'designation','0:field-20':'mobile','0:field-13':'birthplace','0:field-15':'education','1:field-5':'clientName','1:field-13':'presentAddress'},
  'compliance-42': {'0:field-3':'presentAddress'},
  'compliance-29': {'0:field-0':'employerName','0:field-1':'employerName','0:field-6':'employeeCode','0:field-7':'name','0:field-8':'designation'},
  // Wage slips and the Code-on-Wages register: payslip figures (payrollAutofillFacts).
  'compliance-14': {'0:field-0':'paidDays','0:field-1':'rate','0:field-4':'overtime','0:field-15':'gross','0:field-16':'totalDeductions','0:field-17':'net'},
  'compliance-23': {'0:field-10':'wageMode','0:field-12':'paidDays','0:field-17':'basic','0:field-18':'da','0:field-19':'allowances','0:field-20':'overtime','0:field-21':'gross','0:field-27':'advances','0:field-28':'fines','0:field-29':'damage','0:field-30':'totalDeductions','0:field-31':'deductionsOtherRegister','0:field-32':'net',
    '1:field-20':'paidDays','1:field-21':'overtime','1:field-22':'gross','1:field-23':'totalDeductions','1:field-26':'deductionsOther','1:field-27':'net'},
  'compliance-25': {'0:field-20':'paidDays','0:field-21':'overtime','0:field-22':'gross','0:field-23':'totalDeductions','0:field-26':'deductionsOther','0:field-27':'net'},
  'compliance-30': {'0:field-18':'paidDays','0:field-21':'overtime','0:field-24':'gross','0:field-27':'net'},
};
