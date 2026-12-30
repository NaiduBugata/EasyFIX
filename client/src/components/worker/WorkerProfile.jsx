// The Worker's profile in three sections: the person, what they may do and where, and what Customers said.
import { IdCard, MapPinned, Star } from "lucide-react";
import CustomerProfile from "../CustomerProfile";
import Workspace from "../Workspace";
import PageTabs, { useTab } from "./PageTabs";
import WorkerSkills from "./WorkerSkills";

const TABS = [
  ["personal", "Personal Information", IdCard],
  ["skills", "Skills & Service Areas", MapPinned],
  ["ratings", "Ratings & Reviews", Star],
];

export default function WorkerProfile({ d, catalog, send, Mobile }) {
  const tab = useTab(TABS.map(([id]) => id));
  return (
    <CustomerProfile d={d} send={send} Mobile={Mobile} tabs={<PageTabs base="/worker/Profile" label="My Profile" tabs={TABS} value={tab} />}>
      {tab === "skills" ? <WorkerSkills d={d} catalog={catalog} send={send} /> : tab === "ratings" ? <Workspace inner page="Performance" d={d} catalog={catalog} send={send} /> : null}
    </CustomerProfile>
  );
}
