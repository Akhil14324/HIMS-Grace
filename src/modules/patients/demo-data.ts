/** FICTIONAL demonstration patients. Never add real patient information. */
export interface DemoPatient {
  uhid: string;
  name: string;
  age: number;
  sex: "F" | "M";
  lastVisit: string;
}

export const demoPatients: DemoPatient[] = [
  { uhid: "DEMO-000101", name: "Asha Sample", age: 34, sex: "F", lastVisit: "OPD, General Medicine" },
  { uhid: "DEMO-000102", name: "Ravi Example", age: 58, sex: "M", lastVisit: "IPD, Cardiology" },
  { uhid: "DEMO-000103", name: "Meena Testcase", age: 7, sex: "F", lastVisit: "OPD, Paediatrics" },
  { uhid: "DEMO-000104", name: "Joseph Placeholder", age: 45, sex: "M", lastVisit: "Emergency" },
  { uhid: "DEMO-000105", name: "Farah Fictional", age: 29, sex: "F", lastVisit: "Laboratory" },
  { uhid: "DEMO-000106", name: "Kiran Mockford", age: 66, sex: "M", lastVisit: "Radiology" },
];
