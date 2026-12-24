export interface DashboardData {
  metrics: {
    registeredPatients: number;
    todaysAppointments: number;
    opdPatients: number;
    admittedPatients: number;
    availableBeds: number;
    totalBeds: number;
    emergencyCases: number;
  };
  departments: { name: string; pending: number; completed: number }[];
}
