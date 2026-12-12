import clsx from "clsx/lite";
import { Bot, Cable, ChartLine, ChevronsRight, Factory, Gauge, LayoutDashboard, Map as MapIcon, Rocket, TrainFront, Workflow } from "lucide-react";
import { useEffect, useState } from "react";
import type { SourceInfo } from "../../src/shared/types.ts";
import { api, useLatest, useOptions } from "./api.ts";
import { BeltsView } from "./views/BeltsView.tsx";
import { CircuitsView } from "./views/CircuitsView.tsx";
import { LogisticsView } from "./views/LogisticsView.tsx";
import { MachinesView } from "./views/MachinesView.tsx";
import { MapView } from "./views/MapView.tsx";
import { OverviewView } from "./views/OverviewView.tsx";
import { PlatformsView } from "./views/PlatformsView.tsx";
import { RatiosView } from "./views/RatiosView.tsx";
import { StatisticsView } from "./views/StatisticsView.tsx";
import { TrainsView } from "./views/TrainsView.tsx";

const ROUTES = [
  { id: "overview", label: "Overview", icon: LayoutDashboard },
  { id: "statistics", label: "Statistics", icon: ChartLine },
  { id: "ratios", label: "Production chain", icon: Workflow },
  { id: "machines", label: "Machines", icon: Factory },
  { id: "logistics", label: "Logistics", icon: Bot },
  { id: "platforms", label: "Space platforms", icon: Rocket },
  { id: "trains", label: "Trains", icon: TrainFront },
  { id: "belts", label: "Belts", icon: ChevronsRight },
  { id: "map", label: "Bottleneck map", icon: MapIcon },
  { id: "circuits", label: "Circuit networks", icon: Cable },
] as const;
type Route = (typeof ROUTES)[number]["id"];

function useRoute(): Route {
  const read = () => {
    const hash = window.location.hash.replace(/^#\/?/, "");
    return (ROUTES.some((route) => route.id === hash) ? hash : "overview") as Route;
  };
  const [route, setRoute] = useState<Route>(read);
  useEffect(() => {
    const onHash = () => setRoute(read());
    window.addEventListener("hashchange", onHash);
    return () => window.removeEventListener("hashchange", onHash);
  }, []);
  return route;
}

export function App() {
  const route = useRoute();
  const latest = useLatest();
  const options = useOptions();
  const [source, setSource] = useState<SourceInfo | null>(null);

  useEffect(() => {
    api<{ current: SourceInfo }>("saves").then((saves) => setSource(saves.current)).catch(() => undefined);
  }, [latest]);

  return (
    <div className="flex min-h-screen flex-col bg-neutral-900 font-sans text-sm text-neutral-100 md:flex-row">
      <nav className="flex shrink-0 flex-col gap-1 border-b border-neutral-800 bg-neutral-950 p-4 md:sticky md:top-0 md:h-screen md:w-60 md:border-r md:border-b-0">
        <h1 className="mb-5 flex items-center gap-2 font-display text-xl font-bold text-amber-500">
          <Gauge className="size-5" /> Factorio Agent
        </h1>
        {ROUTES.map(({ id, label, icon: Icon }) => (
          <a
            key={id}
            href={`#/${id}`}
            className={clsx(
              "flex items-center gap-3 rounded-sm border-l-2 px-3 py-2 transition",
              route === id ? "border-amber-500 bg-neutral-800 text-amber-400" : "border-transparent text-neutral-300 hover:bg-neutral-900 hover:text-neutral-100",
            )}
          >
            <Icon className="size-4" /> {label}
          </a>
        ))}
        <div className="mt-auto hidden pt-6 text-xs leading-relaxed text-neutral-500 md:block">
          {source?.save ? (
            <>
              <div>
                Save: <strong className="text-neutral-200">{source.save}</strong>
              </div>
              <div>Saved {source.save_age_minutes} min ago</div>
              {source.newer_save_available && <div className="text-amber-400">Newer save found. It loads on the next query.</div>}
            </>
          ) : (
            <div>Mode: {source?.mode ?? "..."}</div>
          )}
          <div className="mt-2">Updates live when the agent runs a tool.</div>
        </div>
      </nav>
      <main className="min-w-0 flex-1 p-6">
        {route === "overview" && <OverviewView />}
        {route === "statistics" && <StatisticsView options={options} />}
        {route === "ratios" && <RatiosView latest={latest.ratios} options={options} />}
        {route === "machines" && <MachinesView latest={latest.machines} options={options} />}
        {route === "logistics" && <LogisticsView latest={latest.logistics} options={options} />}
        {route === "platforms" && <PlatformsView latest={latest.platforms} />}
        {route === "trains" && <TrainsView latest={latest.trains} options={options} />}
        {route === "belts" && <BeltsView latest={latest.belts} options={options} />}
        {route === "map" && <MapView latest={latest.map} options={options} />}
        {route === "circuits" && <CircuitsView latest={latest.circuits} options={options} />}
      </main>
    </div>
  );
}
