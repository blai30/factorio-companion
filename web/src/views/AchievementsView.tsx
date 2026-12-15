import { clsx } from 'clsx/lite'
import { Search, Trophy } from 'lucide-react'
import { useState } from 'react'

import {
  type Achievement,
  type AchievementsReport,
  type AchievementStatus,
  formatPlayTime,
} from '../../../src/shared/types.ts'
import { fmt, type Latest } from '../api.ts'
import {
  Button,
  Empty,
  ErrorText,
  Field,
  Icon,
  Input,
  Meter,
  PageHeader,
  Panel,
  Select,
  Stat,
  Updated,
  useQuery,
} from '../components.tsx'

type Props = { latest: Latest['achievements'] }

const GROUPS: { status: AchievementStatus; title: string }[] = [
  { status: 'in_progress', title: 'In progress' },
  { status: 'eligible', title: 'Eligible' },
  { status: 'unverifiable', title: "Can't verify" },
  { status: 'ineligible', title: 'Not eligible in this save' },
  { status: 'unlocked', title: 'Unlocked' },
]

const FILTERS = [
  { value: 'all', label: 'All' },
  { value: 'locked', label: 'Not unlocked' },
  { value: 'ineligible', label: 'Not eligible' },
] as const
type Filter = (typeof FILTERS)[number]['value']

const SOURCE_LABELS: Record<keyof AchievementsReport['sources'], string> = {
  dat: 'achievements.dat (progress)',
  steam: "Steam's achievement cache (unlocks)",
}

function Detail({ achievement }: { achievement: Achievement }) {
  const { status, progress, reason, unlocked_at } = achievement
  if (status === 'unlocked')
    return (
      <span className="text-xs text-neutral-400">
        {unlocked_at ? new Date(unlocked_at).toLocaleDateString() : 'Unlocked'}
      </span>
    )
  if (reason)
    return (
      <span
        className={clsx(
          'max-w-72 rounded-sm px-1.5 py-0.5 text-xs ring-1',
          status === 'ineligible'
            ? 'bg-rose-950 text-rose-300 ring-rose-800'
            : 'bg-neutral-900 text-neutral-400 ring-neutral-700'
        )}
      >
        {reason}
      </span>
    )
  if (!progress) return null
  const time = progress.unit === 'ticks'
  return (
    <div className="w-48">
      <Meter
        value={progress.current / progress.target}
        className={time ? 'fill-amber-400' : 'fill-sky-400'}
      />
      <div className="mt-1 text-xs text-neutral-400">
        {time
          ? `${formatPlayTime(progress.target - progress.current)} left of ${formatPlayTime(progress.target)}`
          : `${fmt(progress.current)} / ${fmt(progress.target)}`}
      </div>
    </div>
  )
}

function Row({ achievement }: { achievement: Achievement }) {
  return (
    <li className="flex items-center gap-3 py-2">
      <Icon name={achievement.name} achievement className="size-10" />
      <div className="min-w-0 flex-1">
        <div className="font-semibold">{achievement.title}</div>
        <div className="text-xs text-neutral-400">
          {achievement.description}
          {achievement.note && ` (${achievement.note})`}
        </div>
      </div>
      <Detail achievement={achievement} />
    </li>
  )
}

export function AchievementsView({ latest }: Props) {
  const [filter, setFilter] = useState<Filter>('all')
  const [search, setSearch] = useState('')
  const { busy, error, run } = useQuery('achievements')
  const report = latest?.result
  const query = search.trim().toLowerCase()
  const shown = (report?.achievements ?? []).filter(
    (achievement) =>
      (filter === 'all' ||
        (filter === 'locked'
          ? achievement.status !== 'unlocked'
          : achievement.status === 'ineligible')) &&
      (!query ||
        achievement.name.includes(query) ||
        achievement.title.toLowerCase().includes(query))
  )
  const count = (status: AchievementStatus) =>
    report?.achievements.filter((achievement) => achievement.status === status).length ?? 0
  const failedSources = report
    ? (['dat', 'steam'] as const).filter((key) => report.sources[key].error)
    : []

  return (
    <>
      <PageHeader
        title="Achievements"
        description="Unlocked achievements, progress, and what this save can still earn."
      />
      <Panel>
        <form className="flex flex-wrap items-end gap-3" onSubmit={run({})}>
          <Field label="Show">
            <Select value={filter} onChange={(event) => setFilter(event.target.value as Filter)}>
              {FILTERS.map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Search">
            <Input
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              placeholder="Name"
            />
          </Field>
          <Button disabled={busy}>
            <Search className="size-4" /> Show achievements
          </Button>
        </form>
      </Panel>
      <ErrorText error={error} />
      {!latest || !report ? (
        <Empty>No achievements query yet. Run one above or ask the agent about achievements.</Empty>
      ) : (
        <>
          <Updated at={latest.at} />
          <div className="mb-5 flex flex-wrap gap-3">
            <Stat label="Unlocked" value={`${report.unlocked} / ${report.total}`} />
            <Stat label="Play time" value={formatPlayTime(report.ticks_played)} />
            <Stat label="Still possible" value={count('in_progress') + count('eligible')} />
            <Stat
              label="Not eligible"
              value={
                <span className={count('ineligible') > 0 ? 'text-rose-400' : undefined}>
                  {count('ineligible')}
                </span>
              }
            />
          </div>
          {report.commands_used && (
            <Panel>
              <p className="text-rose-300">
                Achievements are disabled in this save (console commands or the map editor were
                used). They can't be earned in it.
              </p>
            </Panel>
          )}
          {failedSources.map((key) => (
            <Panel key={key}>
              <p className="text-amber-300">
                {SOURCE_LABELS[key]} couldn't be read: {report.sources[key].error}
              </p>
            </Panel>
          ))}
          {shown.length === 0 && <Empty>No achievements match this filter.</Empty>}
          {GROUPS.map(({ status, title }) => {
            const items = shown.filter((achievement) => achievement.status === status)
            return (
              items.length > 0 && (
                <Panel
                  key={status}
                  title={`${title} (${items.length})`}
                  icon={<Trophy className="size-4 text-amber-500" />}
                >
                  <ul className="divide-y divide-neutral-700">
                    {items.map((achievement) => (
                      <Row key={achievement.name} achievement={achievement} />
                    ))}
                  </ul>
                </Panel>
              )
            )
          })}
        </>
      )}
    </>
  )
}
