import {
  Activity, Ambulance, BarChart3, BedDouble, Building2, CalendarDays, ClipboardList,
  FlaskConical, HeartPulse, LayoutDashboard, Pill, Receipt, ScanLine, Scissors,
  Settings, ShieldCheck, ShieldPlus, Stethoscope, Users, Wrench,
  type LucideIcon,
} from "lucide-react";

export interface NavItem {
  slug: string;
  title: string;
  icon: LucideIcon;
}

export interface NavGroup {
  title: string;
  items: NavItem[];
}

export const navigation: NavGroup[] = [
  {
    title: "Overview",
    items: [
      { slug: "dashboard", title: "Dashboard", icon: LayoutDashboard },
      { slug: "my-work", title: "My Work", icon: ClipboardList },
    ],
  },
  {
    title: "Patient Care",
    items: [
      { slug: "patients", title: "Patient Management", icon: Users },
      { slug: "appointments", title: "Appointments", icon: CalendarDays },
      { slug: "opd", title: "OPD", icon: Stethoscope },
      { slug: "ipd", title: "IPD", icon: BedDouble },
      { slug: "emergency", title: "Emergency", icon: Ambulance },
    ],
  },
  {
    title: "Clinical",
    items: [
      { slug: "clinical", title: "Clinical Management", icon: HeartPulse },
      { slug: "operation-theatre", title: "Operation Theatre", icon: Scissors },
      { slug: "icu", title: "ICU", icon: Activity },
    ],
  },
  {
    title: "Diagnostics & Pharmacy",
    items: [
      { slug: "laboratory", title: "Laboratory", icon: FlaskConical },
      { slug: "radiology", title: "Radiology", icon: ScanLine },
      { slug: "pharmacy", title: "Pharmacy", icon: Pill },
    ],
  },
  {
    title: "Finance",
    items: [
      { slug: "billing", title: "Billing", icon: Receipt },
      { slug: "insurance", title: "Insurance", icon: ShieldPlus },
    ],
  },
  {
    title: "Operations",
    items: [
      { slug: "operations", title: "Hospital Operations", icon: Wrench },
      { slug: "departments", title: "Departments", icon: Building2 },
    ],
  },
  {
    title: "System",
    items: [
      { slug: "reports", title: "Reports", icon: BarChart3 },
      { slug: "administration", title: "Administration", icon: ShieldCheck },
      { slug: "settings", title: "Settings", icon: Settings },
    ],
  },
];

export const navItems: NavItem[] = navigation.flatMap((group) => group.items);
