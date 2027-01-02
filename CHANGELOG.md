# Changelog

## Unreleased

### Changed

- Flat, minimal dashboard design
- Sidebar pages are grouped by topic
- Sidebar is a single scrolling row on small screens

### Fixed

- Empty gaps between panels on the Overview page
- Power values wrapping onto two lines
- Charts overflowing on small screens

## 0.7.1

### Added

- Quality on Lifetime stats
- Search and filters on the Lifetime stats tables
- Items recycled
- Player deaths
- Land mines exploded and destroyed

### Fixed

- Exploded land mines listed as kills
- `get_lifetime_stats` saying player deaths aren't recorded

## 0.7.0

### Added

- Lifetime stats page and `get_lifetime_stats` tool

### Fixed

- Missing icons for worms and pentapods

## 0.6.0

### Added

- eSPM and SPM on the Overview page and in `get_research`

### Changed

- Research page shows eSPM and SPM instead of "Research rate"

## 0.5.0

### Added

- "Reload when I save" setting to keep an agent on the same copy while you play
- "Load latest" button in the sidebar when that setting is off

### Fixed

- Bottom of the sidebar cut off on short windows

## 0.4.1

### Changed

- `advance_ticks` runs as fast as the machine allows instead of at normal game speed
- Brighter secondary text and larger notes in the dashboard

### Fixed

- `advance_ticks` timing out on long runs
- `advance_ticks` waiting two minutes to fail after a crash or a newer save
- Error when Factorio rotates autosaves while the saves folder is being read
- Space platforms shown as "Platform 1" instead of their own name in the power tables

## 0.4.0

### Added

- Settings page for the save to watch, `factorio.exe`, and the Factorio data folder
- Option to follow a playthrough's autosaves
- Prebuilt releases
- `--open` flag to open the dashboard in the browser

### Changed

- `load_save` picks a save until the app restarts, then the save from Settings is used again

### Fixed

- Blank or wrong icons for some technologies
- Error on the electricity chart when the player is on a space platform
- Space platforms missing from the Power page and overview
- Power stats leaving out machines above normal quality
