import { Plugin, Slot, TitlebarItem, usePlugin } from "@opencode/plugin/gui"
import { For, Show, createMemo, createSignal, onMount } from "solid-js"

import { RoomsRpc } from "./rpc.js"

function RoomsButton() {
  const ctx = usePlugin()

  return (
    <div
      style={{
        position: "fixed",
        right: "16px",
        bottom: "16px",
        "z-index": "1000",
      }}
    >
      <ctx.ui.Button
        variant="contrast"
        onClick={() =>
          ctx.dialogs.open((dialog) => <RoomsDialog onClose={dialog.close} />)
        }
      >
        Rooms
      </ctx.ui.Button>
    </div>
  )
}

function RoomsDialog(props: { onClose: () => void }) {
  const ctx = usePlugin()
  const [rooms, setRooms] = createSignal([])
  const [room, setRoom] = createSignal("")
  const [member, setMember] = createSignal("")
  const [name, setName] = createSignal("")
  const [role, setRole] = createSignal("")
  const [model, setModel] = createSignal("")
  const [agent, setAgent] = createSignal("")
  const [modelOptions, setModelOptions] = createSignal([])
  const [agentOptions, setAgentOptions] = createSignal([])
  const [prompt, setPrompt] = createSignal("")
  const [readOnly, setReadOnly] = createSignal(false)
  const [busy, setBusy] = createSignal(false)
  const [message, setMessage] = createSignal("")

  const currentRoom = createMemo(() => rooms().find((entry) => entry.id === room()))
  const members = createMemo(() => currentRoom()?.members ?? [])
  const currentMember = createMemo(() => members().find((entry) => entry.name === member()))

  const fillMember = (entry) => {
    if (!entry) return
    setMember(entry.name)
    setName(entry.name)
    setRole(entry.role ?? "")
    setModel(entry.model ?? "")
    setAgent(entry.agent ?? "")
    setPrompt(entry.prompt ?? "")
    setReadOnly(Boolean(entry.readOnly))
    setMessage("")
  }

  const choices = (items, value) => {
    const list = [{ value: "", label: "Inherit from session" }, ...(items ?? [])]
    if (value && !list.some((item) => item.value === value)) list.push({ value, label: value })
    return list
  }

  const loadOptions = async () => {
    try {
      const result = await ctx.client.rpc(RoomsRpc).options({})
      setModelOptions(result?.models ?? [])
      setAgentOptions(result?.agents ?? [])
    } catch {
      // Older hosts may not expose model/agent lists; the fields still show
      // the inherited values and existing custom values.
    }
  }

  const load = async () => {
    try {
      const result = await ctx.client.rpc(RoomsRpc).list({})
      const list = result?.rooms ?? []
      setRooms(list)
      const selected = list.find((entry) => entry.id === room()) ?? list[0]
      if (selected) {
        setRoom(selected.id)
        fillMember(selected.members?.[0])
      } else {
        setRoom("")
        setMember("")
      }
    } catch (error) {
      setMessage(`Could not load rooms: ${String(error)}`)
    }
  }

  const selectRoom = (id: string) => {
    const selected = rooms().find((entry) => entry.id === id)
    setRoom(id)
    fillMember(selected?.members?.[0])
  }

  const save = async () => {
    if (!room() || !member()) return
    setBusy(true)
    setMessage("")
    try {
      const result = await ctx.client.rpc(RoomsRpc).update({
        room: room(),
        name: member(),
        newName: name() !== member() ? name() : undefined,
        role: role() || undefined,
        model: model() || undefined,
        agent: agent() || undefined,
        prompt: prompt(),
        readOnly: readOnly(),
      })
      setMessage(result?.ok ? "Saved." : "Save failed.")
      await load()
    } catch (error) {
      setMessage(`Save failed: ${String(error)}`)
    } finally {
      setBusy(false)
    }
  }

  // `as any` keeps the build independent of the host's generated Solid prop
  // types; the runtime components provide their own controls.
  const ui = ctx.ui as any

  onMount(() => {
    void loadOptions()
    void load()
  })

  return (
    <ui.Dialog
      title="Rooms — bot configuration"
      description="Name, role, model, agent and persistent job prompt. Changes apply to the next turn."
      size="large"
      footer={
        <>
          <ui.Button onClick={() => void load()}>Reload</ui.Button>
          <ui.Button onClick={props.onClose}>Close</ui.Button>
        </>
      }
    >
      <div style={{ display: "flex", "flex-direction": "column", gap: "12px" }}>
        <Show
          when={rooms().length > 0}
          fallback={<div>No active room. Create one through a room_create tool call first.</div>}
        >
          <ui.Select
            label="Room"
            value={room()}
            options={rooms().map((entry) => ({ value: entry.id, label: entry.name }))}
            onChange={selectRoom}
          />
          <ui.Select
            label="Bot"
            value={member()}
            options={members().map((entry) => ({ value: entry.name, label: `${entry.name} (${entry.role})` }))}
            onChange={(value: string) => {
              const selected = members().find((entry) => entry.name === value)
              fillMember(selected)
            }}
          />
          <Show when={currentMember()}>
            <ui.TextInput label="Name" value={name()} onInput={setName} />
            <ui.TextInput label="Role" value={role()} onInput={setRole} />
            <ui.Select
              label="Model"
              value={model()}
              options={choices(modelOptions(), model())}
              onChange={setModel}
            />
            <ui.Select
              label="Agent"
              value={agent()}
              options={choices(agentOptions(), agent())}
              onChange={setAgent}
            />
            <label style={{ display: "grid", gap: "6px", "font-size": "12px" }}>
              Job prompt
              <textarea
                value={prompt()}
                onInput={(event) => setPrompt(event.currentTarget.value)}
                rows={7}
                style={{ width: "100%", resize: "vertical", padding: "8px", "font-family": "inherit" }}
                placeholder="Persistent role and work instructions for this bot..."
              />
            </label>
            <ui.Switch label="Read only (metadata)" checked={readOnly()} onChange={setReadOnly} />
            <div style={{ display: "flex", gap: "8px", "align-items": "center" }}>
              <ui.Button variant="submit" busy={busy()} disabled={busy()} onClick={save}>
                Save bot
              </ui.Button>
              <Show when={message()}>
                <span style={{ "font-size": "12px", opacity: 0.8 }}>{message()}</span>
              </Show>
            </div>
          </Show>
        </Show>
      </div>
    </ui.Dialog>
  )
}

export default Plugin.define({
  i18n: {
    en: {
      title: "Rooms",
    },
  },
  setup(ctx) {
    const open = () =>
      ctx.dialogs.open((dialog) => <RoomsDialog onClose={dialog.close} />)

    ctx.add(Slot, {
      at: "window.bottom",
      render: () => <RoomsButton />,
    })

    // The floating button is the primary entry. The titlebar pill is a
    // fallback for windows where the bottom slot is hidden or clipped.
    ctx.add(TitlebarItem, () => ({
      id: "rooms",
      label: "Rooms",
      title: "Configure room bots",
      run: open,
    }))
  },
})
