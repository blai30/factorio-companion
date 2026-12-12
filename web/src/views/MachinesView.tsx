import { Factory, Search } from "lucide-react";
import { useState } from "react";
import { asArray, type MachineGroup } from "../../../src/shared/types.ts";
import { fmt, pretty, type Latest, type Options } from "../api.ts";
import {
  Button,
  Chip,
  Empty,
  ErrorText,
  Field,
  Gps,
  Icon,
  Input,
  Legend,
  Named,
  PageHeader,
  Panel,
  Select,
  Slot,
  Stat,
  StatusBar,
  Table,
  Td,
  Th,
  Updated,
  useQuery,
} from "../components.tsx";

type Props = { latest: Latest["machines"]; options: Options | null };

/** Crafting groups list `outputs`; mining drill groups only have `output_per_min_total`. */
function outputRates(group: MachineGroup) {
  const totals = group.outputs?.map((flow) => [flow.name, flow.per_min_total] as const) ?? Object.entries(group.output_per_min_total ?? {});
  return totals.map(([name, rate]) => (
    <Chip key={name}>
      <Icon name={name} className="size-4" /> {fmt(rate)}
    </Chip>
  ));
}

/** The recipe a crafting group runs, or the resource a drill group mines. */
function GroupTarget({ group }: { group: MachineGroup }) {
  const name = group.recipe ?? group.resource;
  return name ? <Named name={name} /> : <span className="text-neutral-500">No recipe</span>;
}

export function MachinesView({ latest, options }: Props) {
  const [item, setItem] = useState("");
  const [surface, setSurface] = useState("*");
  const { busy, error, run } = useQuery("machines");
  const groups = asArray(latest?.result.groups);
  const total = groups.reduce((sum, group) => sum + group.count, 0);
  const working = groups.reduce((sum, group) => sum + group.working_fraction * group.count, 0);

  return (
    <>
      <PageHeader title="Machines" description="Machines grouped by recipe and setup, with what each group is doing right now." />
      <Panel>
        <form className="flex flex-wrap items-end gap-3" onSubmit={run({ surface, limit: 80, ...(item ? { item } : {}) })}>
          <Field label="Item (optional)">
            <span className="flex items-center gap-2">
              <Icon name={item} key={item} />
              <Input list="machine-items" value={item} onChange={(event) => setItem(event.target.value)} placeholder="any" />
            </span>
          </Field>
          <Field label="Surface">
            <Select value={surface} onChange={(event) => setSurface(event.target.value)}>
              <option value="*">All surfaces</option>
              {options?.surfaces.map((name) => (
                <option key={name} value={name}>{name}</option>
              ))}
            </Select>
          </Field>
          <Button disabled={busy}>
            <Search className="size-4" /> Find
          </Button>
          <datalist id="machine-items">
            {options?.items.map((name) => <option key={name} value={name} />)}
          </datalist>
        </form>
      </Panel>
      <ErrorText error={error} />
      {!latest ? (
        <Empty>No machine query yet. Run one above or ask the agent about your machines.</Empty>
      ) : (
        <>
          <Updated at={latest.at} />
          <div className="mb-5 flex flex-wrap gap-3">
            <Stat label="Machines" value={total.toLocaleString()} icon="assembling-machine-3" />
            <Stat label="Groups" value={groups.length} />
            <Stat label="Working" value={total ? `${Math.round((working / total) * 100)}%` : "-"} />
          </div>
          <Panel title="Groups" icon={<Factory className="size-4 text-amber-500" />} actions={<Legend />}>
            <Table>
              <thead>
                <tr>
                  <Th>Machine</Th>
                  <Th>Recipe</Th>
                  <Th>Surface</Th>
                  <Th>Status</Th>
                  <Th numeric>Speed</Th>
                  <Th numeric>Prod</Th>
                  <Th>Modules</Th>
                  <Th>Output/min</Th>
                  <Th>Example</Th>
                </tr>
              </thead>
              <tbody>
                {groups.map((group, i) => (
                  <tr key={i}>
                    <Td>
                      <span className="flex items-center gap-2" title={pretty(group.machine)}>
                        <Slot name={group.machine_quality === "normal" ? group.machine : `${group.machine}@${group.machine_quality}`} count={group.count} />
                      </span>
                    </Td>
                    <Td>
                      <GroupTarget group={group} />
                    </Td>
                    <Td>{pretty(group.surface)}</Td>
                    <Td><StatusBar status={group.status} /></Td>
                    <Td numeric>{group.crafting_speed === undefined ? "" : fmt(group.crafting_speed, 2)}</Td>
                    <Td numeric>{group.productivity ? `+${Math.round(group.productivity * 100)}%` : ""}</Td>
                    <Td>
                      {asArray(group.modules).map((module) => (
                        <Chip key={`${module.name}${module.quality}`}>
                          <Icon name={module.quality ? `${module.name}@${module.quality}` : module.name} className="size-4" /> {module.count}
                        </Chip>
                      ))}
                      {group.beacon_count ? (
                        <Chip>
                          <Icon name="beacon" className="size-4" /> {group.beacon_count}
                        </Chip>
                      ) : null}
                    </Td>
                    <Td>{outputRates(group)}</Td>
                    <Td>{group.sample_positions[0] && <Gps value={group.sample_positions[0]} />}</Td>
                  </tr>
                ))}
              </tbody>
            </Table>
          </Panel>
        </>
      )}
    </>
  );
}
