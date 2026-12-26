/** FICTIONAL setup shared by the local seed and the demo loader. */

/** Each branch gets the whole catalogue; only these are switched on, with their modules. */
export const departmentModules: Record<string, string[]> = {
  GENMED: ["opd", "emr"],
  CARD: ["opd", "emr"],
  PAED: ["opd", "emr"],
  GENSURG: ["opd", "operation-theatre", "emr"],
  ANAES: ["operation-theatre"],
  EMERG: ["emergency"],
  LAB: ["laboratory"],
  RAD: ["radiology"],
  PHARM: ["pharmacy"],
  FIN: ["insurance"],
};

/** [code, name, module, category, performing department, turnaround minutes] */
export const services = [
  ["LAB-CBC", "Complete blood count", "laboratory", "LAB_TEST", "LAB", 120],
  ["RAD-CXR", "Chest X-ray", "radiology", "IMAGING", "RAD", 90],
  ["PHAR-SUPPLY", "Medicine supply", "pharmacy", "MEDICINE", "PHARM", 60],
  ["OT-BOOK", "Operation theatre booking", "operation-theatre", "PROCEDURE", "GENSURG", 1440],
  ["ANAES-PAC", "Pre-anaesthesia assessment", "operation-theatre", "ASSESSMENT", "ANAES", 480],
  ["INS-PREAUTH", "Insurance pre-authorisation", "insurance", "ADMIN", "FIN", 1440],
] as const;
