// The Super Admin's sidebar. Pages that belong together open under one parent.
import { Activity, BookOpen, ClipboardList, HardHat, LayoutDashboard, MapPinned, Settings, ShieldAlert, UserCog, UserRound, Users, Wallet } from "lucide-react";

const item = (label, page, query = {}) => ({ label, page, query });

export const SUPER_NAVIGATION = [
  { label: "Overview", page: "Overview", icon: LayoutDashboard },
  { label: "Locations", icon: MapPinned, items: [item("States & Districts", "Regions"), item("All Locations", "Coverage")] },
  { label: "Administrators", page: "Administrators", icon: UserCog },
  {
    label: "Workforce", icon: HardHat,
    items: [
      item("All Agents", "Agents"),
      item("All Workers", "Workers"),
      item("Pending Verification", "Verification"),
      item("Skill Requests", "Skills"),
      item("Worker Allocations", "Worker Allocations"),
    ],
  },
  { label: "Customers", page: "Customers", icon: Users },
  { label: "Bookings", icon: ClipboardList, items: [item("All Bookings", "Bookings"), item("Live Operations", "Operations")] },
  { label: "Service Catalog", icon: BookOpen, items: [item("Service Categories", "Categories"), item("All Services", "Services"), item("Professions & Skills", "Professions")] },
  {
    label: "Finance", icon: Wallet,
    items: [
      item("Financial Overview", "Finance"),
      item("Pricing and Commission", "Pricing"),
      item("Transactions", "Transactions"),
      item("Worker Earnings", "Earnings"),
      item("Platform Commissions", "Commissions"),
      item("Settlements", "Settlements"),
      item("Invoices", "Invoices"),
      item("Reports", "Reports"),
    ],
  },
  { label: "Disputes", page: "Disputes", icon: ShieldAlert },
  { label: "System Monitoring", icon: Activity, items: [item("Service Status", "Monitoring"), item("Administrative History", "Monitoring", { tab: "history" }), item("Audit Log", "Audit")] },
  { label: "Settings", page: "Settings", icon: Settings },
  { label: "Profile", page: "Profile", icon: UserRound },
];
