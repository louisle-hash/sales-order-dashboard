// Supply planning screens (supplier order plan, Run MRP by supplier, forecast approval, lead time, template import).
// The screen code is the supply/ module (planModule.js), mounted inside the main app so there is one menu and one shell.
import { useEffect, useRef } from "react";
import { mountPlan } from "./planModule.js";
import "./plan.css";

export default function PlanPage({ id }: { id: string }) {
  const host = useRef<HTMLDivElement>(null);
  useEffect(() => { if (host.current) mountPlan(host.current, id); }, [id]);
  return <div className="plan-module" ref={host} />;
}
