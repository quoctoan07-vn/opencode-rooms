import { Rpc } from "@opencode/plugin/rpc"

const memberSchema = {
  type: "object",
  properties: {
    name: { type: "string" },
    role: { type: "string" },
    model: { type: "string" },
    agent: { type: "string" },
    prompt: { type: "string" },
    readOnly: { type: "boolean" },
  },
  required: ["name", "role"],
  additionalProperties: false,
}

const roomSchema = {
  type: "object",
  properties: {
    id: { type: "string" },
    name: { type: "string" },
    status: { type: "string" },
    members: { type: "array", items: memberSchema },
  },
  required: ["id", "name", "status", "members"],
  additionalProperties: false,
}

const updateInput = {
  type: "object",
  properties: {
    room: { type: "string" },
    name: { type: "string" },
    newName: { type: "string" },
    role: { type: "string" },
    model: { type: "string" },
    agent: { type: "string" },
    prompt: { type: "string" },
    readOnly: { type: "boolean" },
  },
  required: ["room", "name"],
  additionalProperties: false,
}

const listOutput = {
  type: "object",
  properties: { rooms: { type: "array", items: roomSchema } },
  required: ["rooms"],
  additionalProperties: false,
}

/**
 * Contract shared by the server plugin and the Desktop GUI.
 *
 * `update` is deliberately admin-scoped: the GUI is part of the local OpenCode
 * process, and the room lead is not necessarily the session the GUI is attached
 * to. The server handler still validates the room/member, model and prompt.
 */
export const RoomsRpc = Rpc.define({
  id: "opencode-rooms",
  methods: {
    list: {
      input: { type: "object", properties: {}, additionalProperties: false },
      output: listOutput,
    },
    options: {
      input: { type: "object", properties: {}, additionalProperties: false },
      output: {
        type: "object",
        properties: {
          models: {
            type: "array",
            items: {
              type: "object",
              properties: { value: { type: "string" }, label: { type: "string" } },
              required: ["value", "label"],
              additionalProperties: false,
            },
          },
          agents: {
            type: "array",
            items: {
              type: "object",
              properties: { value: { type: "string" }, label: { type: "string" } },
              required: ["value", "label"],
              additionalProperties: false,
            },
          },
        },
        required: ["models", "agents"],
        additionalProperties: false,
      },
    },
    update: {
      input: updateInput,
      output: {
        type: "object",
        properties: {
          ok: { type: "boolean" },
          room: { type: "string" },
          member: { type: "string" },
        },
        required: ["ok", "room", "member"],
        additionalProperties: false,
      },
    },
  },
  events: {},
})
