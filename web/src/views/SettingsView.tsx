import type { SettingsReport, UserSettings } from '@shared/types.ts'
import { Save } from 'lucide-react'
import { type FormEvent, useState } from 'react'

import { api, useSettings } from '@/api.ts'
import { Button, Empty, ErrorText, Field, Input, PageHeader, Panel, Select } from '@/components.tsx'

function SettingsForm({ report }: { report: SettingsReport }) {
  const [settings, setSettings] = useState(report.settings)
  const [current, setCurrent] = useState(report)
  const [result, setResult] = useState<{ error: string | null } | null>(null)
  const [busy, setBusy] = useState(false)
  const { in_use, locked } = current
  const watched = settings.watched_save
  // Keeps a watched save that was deleted or is an autosave visible in the list.
  const saves =
    watched && !current.saves.includes(watched) ? [watched, ...current.saves] : current.saves

  const update = (changes: Partial<UserSettings>) => {
    setSettings((previous) => ({ ...previous, ...changes }))
    setResult(null)
  }
  const submit = async (event: FormEvent) => {
    event.preventDefault()
    setBusy(true)
    setResult(null)
    try {
      const saved = await api<SettingsReport>('settings', settings)
      setCurrent(saved)
      setSettings(saved.settings)
      setResult({ error: null })
    } catch (err) {
      setResult({ error: (err as Error).message })
    } finally {
      setBusy(false)
    }
  }

  return (
    <form onSubmit={submit} className="max-w-3xl">
      <Panel title="Save">
        <div className="flex flex-col gap-4">
          <Field label="Save to watch">
            <Select
              value={watched ?? ''}
              onChange={(event) => update({ watched_save: event.target.value || null })}
            >
              <option value="">Newest save</option>
              {saves.map((save) => (
                <option key={save} value={save}>
                  {save}
                </option>
              ))}
            </Select>
          </Field>
          {watched && (
            <label className="flex items-center gap-2 text-neutral-300">
              <input
                type="checkbox"
                checked={settings.include_autosaves}
                onChange={(event) => update({ include_autosaves: event.target.checked })}
                className="accent-amber-500"
              />
              Include autosaves from the same playthrough
            </label>
          )}
          <div>
            <label className="flex items-center gap-2 text-neutral-300">
              <input
                type="checkbox"
                checked={settings.reload_on_save}
                onChange={(event) => update({ reload_on_save: event.target.checked })}
                aria-describedby="reload-on-save-note"
                className="accent-amber-500"
              />
              Reload when I save
            </label>
            <p id="reload-on-save-note" className="mt-1 text-sm text-neutral-400">
              Turn off to keep an agent on the same copy while you play. Load your latest save from
              the sidebar, or ask the agent to.
            </p>
          </div>
        </div>
      </Panel>
      <Panel title="Factorio">
        <div className="flex flex-col gap-4">
          <Field
            label={
              locked.factorio_exe ? 'factorio.exe (set by FACTORIO_EXE)' : 'Path to factorio.exe'
            }
          >
            <Input
              value={
                locked.factorio_exe ? (in_use.factorio_exe ?? '') : (settings.factorio_exe ?? '')
              }
              placeholder={in_use.factorio_exe ?? 'Not found'}
              disabled={locked.factorio_exe}
              spellCheck={false}
              onChange={(event) => update({ factorio_exe: event.target.value || null })}
            />
          </Field>
          <Field
            label={
              locked.user_data_dir
                ? 'Factorio data folder (set by FACTORIO_USER_DATA_DIR)'
                : 'Factorio data folder (contains saves and mods)'
            }
          >
            <Input
              value={locked.user_data_dir ? in_use.user_data_dir : (settings.user_data_dir ?? '')}
              placeholder={in_use.user_data_dir}
              disabled={locked.user_data_dir}
              spellCheck={false}
              onChange={(event) => update({ user_data_dir: event.target.value || null })}
            />
          </Field>
          <p className="text-sm text-neutral-400">Leave a path empty to detect it.</p>
        </div>
      </Panel>
      <ErrorText error={result?.error ?? null} />
      <div className="flex items-center gap-3">
        <Button disabled={busy}>
          <Save className="size-4" /> Save
        </Button>
        <span role="status" className="text-neutral-400">
          {result?.error === null && 'Saved'}
        </span>
        <span className="ml-auto text-xs text-neutral-400">Version {current.version}</span>
      </div>
    </form>
  )
}

export function SettingsView() {
  const { data, error } = useSettings()
  return (
    <>
      <PageHeader title="Settings" description="Which save to watch and where Factorio is." />
      <ErrorText error={error} />
      {data ? <SettingsForm report={data} /> : !error && <Empty>Loading...</Empty>}
    </>
  )
}
