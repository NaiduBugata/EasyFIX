import { LayoutDashboard, MapPinned, ClipboardList, UserCog, HardHat, Users, ShieldCheck, ListChecks, Briefcase, BookOpen, Map, Receipt, Wallet, Percent, ShieldAlert, ChartColumn, ScrollText, Settings, UserRound, X, CircleCheck, BriefcaseBusiness, House, Wrench, Star, CalendarClock, History, LifeBuoy } from "lucide-react";

// Shared portal navigation icons (Lucide outline icons).
// Names shown for pages whose address stays as it was.
export const MENU = { Help: "Help & Support", Regions: "Regions" };
/** The name of a page in a portal. The Worker's account page is called as in the Customer portal. */
export const nameOf = (base, p) => (p === "Profile" && base === "/worker" ? "My Profile" : MENU[p] || p);
export const PORTAL_ICONS = {
  Overview: LayoutDashboard, Home: House, Operations: MapPinned, Bookings: ClipboardList,
  Agents: UserCog, Workers: HardHat, Customers: Users, Verification: ShieldCheck,
  "Worker Allocations": ListChecks, Applications: ListChecks, Skills: Briefcase,
  Professions: Briefcase, Catalog: BookOpen, Coverage: Map, Regions: MapPinned, Areas: Map, Addresses: Map,
  Transactions: Receipt, Payments: Receipt, Settlements: Wallet, Earnings: Wallet,
  Commissions: Percent, Disputes: ShieldAlert, Reports: ChartColumn, 
  Audit: ScrollText, Settings, Profile: UserRound, Services: Wrench, Favourites: Star,
  Reviews: Star, Scheduled: CalendarClock, History, Jobs: BriefcaseBusiness, Help: LifeBuoy,
  Approved: CircleCheck, Rejected: X,
};
export const pathOf = (base, pages, p) => (p === pages[0] ? base : base + "/" + p);
