import { Zoom } from "@visx/zoom";
import clsx from "clsx/lite";
import { Map as MapIcon, Search } from "lucide-react";
import { useState } from "react";
import { asArray, statusCategory, type MapReport } from "../../../src/shared/types.ts";
import { pretty, type Latest, type Options } from "../api.ts";
import { Button, Empty, ErrorText, Field, Input, Legend, PageHeader, Panel, Responsive, Select, Stat, STATUS, SvgIcon, Updated, useQuery } from "../components.tsx";

type Props = { latest: Latest["map"]; options: Options | null };

const HEIGHT = 640;

function AreaMap({ report, width, coverage }: { report: MapReport; width: number; coverage: boolean }) {
  const machines = asArray(report.machines);
  const belts = asArray(report.belts);
  const roboports = coverage ? asArray(report.roboports) : [];
  // Fit the search circle into the view; one world tile becomes `scale` pixels.
  const scale = Math.min(width, HEIGHT) / (report.radius * 2);
  const toX = (x: number) => (x - report.center.x) * scale + width / 2;
  const toY = (y: number) => (y - report.center.y) * scale + HEIGHT / 2;

  return (
    <Zoom<SVGSVGElement> width={width} height={HEIGHT} scaleXMin={0.5} scaleXMax={12} scaleYMin={0.5} scaleYMax={12}>
      {(zoom) => (
        <svg
          width={width}
          height={HEIGHT}
          ref={zoom.containerRef}
          className={clsx("touch-none rounded-sm bg-neutral-950 shadow-inner shadow-black", zoom.isDragging ? "cursor-grabbing" : "cursor-grab")}
          onPointerDown={zoom.dragStart}
          onPointerMove={zoom.dragMove}
          onPointerUp={zoom.dragEnd}
          onPointerLeave={zoom.dragEnd}
          onDoubleClick={zoom.reset}
        >
          <g transform={zoom.toString()}>
            {/* Group opacity composites each layer once, so overlapping squares merge into a flat union. */}
            <g className="pointer-events-none opacity-10">
              {roboports.map((port, i) => (
                <rect
                  key={i}
                  x={toX(port.x - port.construction_radius)}
                  y={toY(port.y - port.construction_radius)}
                  width={port.construction_radius * 2 * scale}
                  height={port.construction_radius * 2 * scale}
                  className="fill-sky-400"
                />
              ))}
            </g>
            <g className="pointer-events-none opacity-20">
              {roboports.map((port, i) => (
                <rect
                  key={i}
                  x={toX(port.x - port.logistic_radius)}
                  y={toY(port.y - port.logistic_radius)}
                  width={port.logistic_radius * 2 * scale}
                  height={port.logistic_radius * 2 * scale}
                  className="fill-amber-400"
                />
              ))}
            </g>
            {belts.map((belt, i) => (
              <rect key={i} x={toX(belt.x - 0.5)} y={toY(belt.y - 0.5)} width={scale} height={scale} className="fill-neutral-800" />
            ))}
            {machines.map((machine) => {
              const size = Math.min(machine.w, machine.h) * scale;
              return (
                <g key={machine.ref}>
                  <rect
                    x={toX(machine.x)}
                    y={toY(machine.y)}
                    width={machine.w * scale}
                    height={machine.h * scale}
                    rx={1}
                    className={clsx(machine.status === "beacon" ? "fill-neutral-700" : STATUS[statusCategory(machine.status)].fill, "stroke-neutral-950")}
                    fillOpacity={0.85}
                  >
                    <title>{`${pretty(machine.name)}${machine.recipe ? ` (${pretty(machine.recipe)})` : ""}\n${machine.status.replaceAll("_", " ")}\n${machine.ref}`}</title>
                  </rect>
                  {machine.recipe && size >= 12 && (
                    <SvgIcon name={machine.recipe} x={toX(machine.x + machine.w / 2)} y={toY(machine.y + machine.h / 2)} size={size * 0.7} />
                  )}
                </g>
              );
            })}
          </g>
        </svg>
      )}
    </Zoom>
  );
}

export function MapView({ latest, options }: Props) {
  const [surface, setSurface] = useState("");
  const [tag, setTag] = useState("");
  const [radius, setRadius] = useState(60);
  const [coverage, setCoverage] = useState(false);
  const { busy, error, run } = useQuery("map");
  const machines = asArray(latest?.result.machines).filter((machine) => machine.status !== "beacon");
  const counts = { working: 0, starved: 0, blocked: 0, power: 0, idle: 0 };
  for (const machine of machines) counts[statusCategory(machine.status)] += 1;

  const request = { radius, include_belts: true, ...(surface ? { surface } : {}), ...(tag ? { tag } : {}) };

  return (
    <>
      <PageHeader title="Bottleneck map" description="Machines colored by status. Drag to pan, scroll to zoom, double-click to reset." />
      <Panel>
        <form className="flex flex-wrap items-end gap-3" onSubmit={run(request)}>
          <Field label="Surface">
            <Select value={surface} onChange={(event) => setSurface(event.target.value)}>
              <option value="">My current surface</option>
              {options?.surfaces.map((name) => (
                <option key={name} value={name}>{name}</option>
              ))}
            </Select>
          </Field>
          <Field label="Map tag">
            <Select value={tag} onChange={(event) => setTag(event.target.value)}>
              <option value="">None (player position)</option>
              {asArray(options?.tags).map((mapTag, i) => (
                <option key={i} value={mapTag.text}>{mapTag.text} ({mapTag.surface})</option>
              ))}
            </Select>
          </Field>
          <Field label="Radius">
            <Input type="number" min={5} max={400} value={radius} onChange={(event) => setRadius(Number(event.target.value))} className="w-24" />
          </Field>
          <Button disabled={busy}>
            <Search className="size-4" /> Draw
          </Button>
        </form>
      </Panel>
      <ErrorText error={error} />
      {!latest ? (
        <Empty>No map yet. Draw one above or ask the agent to show an area.</Empty>
      ) : (
        <>
          <Updated at={latest.at} />
          <div className="mb-5 flex flex-wrap gap-3">
            <Stat label="Machines" value={machines.length} icon="assembling-machine-3" />
            <Stat label="Working" value={counts.working} />
            <Stat label="Starved" value={counts.starved} />
            <Stat label="Blocked" value={counts.blocked} />
            <Stat label="Power" value={counts.power} />
          </div>
          <Panel
            title={`${pretty(latest.result.surface)} around ${latest.result.center.x}, ${latest.result.center.y}`}
            icon={<MapIcon className="size-4 text-amber-500" />}
            actions={
              <div className="flex flex-wrap items-center gap-4">
                <label className="inline-flex items-center gap-1.5 text-xs text-neutral-400">
                  <input type="checkbox" checked={coverage} onChange={(event) => setCoverage(event.target.checked)} className="accent-amber-500" />
                  Roboport coverage
                </label>
                <Legend />
              </div>
            }
          >
            <Responsive>{(width) => <AreaMap report={latest.result} width={width} coverage={coverage} />}</Responsive>
          </Panel>
        </>
      )}
    </>
  );
}
