# Wizards, the toast transport, and feature ids

Three things here are easy to conflate because they share the id `'ports'`. They
are distinct layers:

## 1. Feature area — `featureId` (e.g. `'ports'`)

A product-area tag, **not** wizard-specific. It associates PTYs, drawer tabs,
running services (`ServiceRunner`), and persisted rows with a feature. It is the
`feature_id` column in the DB (part of a composite primary key), so the string
values are a stored contract — don't rename them lightly. A feature area can own
both a wizard _and_ long-running services under the same `featureId`.

## 2. Wizard — `src/main/wizard/`

The guided setup **flow**. Ports is the only wizard, so the layer is typed to
it rather than generic: the flows' base lifecycle (`WizardOrchestrator`), the
start gate (`decideWizardStart`), and the ports flows with their relevance and
completion checks (`ports/`), which `ipc/wizardIpc.ts` calls directly. A second
wizard would add its own protocol and a way for the IPC to pick between the two.
IPC: `wizard:requestStart` / `wizard:completed`. The feature ids and the drawer
"+" menu are `src/shared/wizards.ts`.

## 3. Toast transport — `WizardHost` + the renderer toast

The **rendering mechanism** a wizard uses, not a wizard itself. The wizard's UI
is a persistent toast in the renderer. `WizardHost` (`src/main/wizard/`) tracks
engagements and bridges each running wizard to the renderer over IPC via an
`IpcWizardChannel`: `wizard:show` pushes a screen, `wizard:message` carries the
user's choice back. The renderer side is `features/ports/wizardToasts.ts`, which turns
each screen into a sonner toast (`PortsWizardToasts.tsx`). Wire protocol:
`src/shared/portsWizardProtocol.ts`. `wizardHost()` (`hostInstance.ts`) is the
one host; `portsOnboardingStart` hands it what `WizardHost.start` needs, and the
wizard shows its first screen as it starts. The orchestrator only needs a
`WizardChannel`, so tests drive a flow through their own.

## In one line

A **wizard** (layer 2) belongs to a **feature area** (layer 1) and renders its UI
through the **toast transport** (layer 3) — `WizardHost` forwards its screens to
a persistent renderer toast and routes the user's choices back.
