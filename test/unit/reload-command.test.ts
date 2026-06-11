/**
 * Unit tests for the /reload builtin ACP slash command.
 *
 * Verifies:
 * - success path: piSession.reload() is called, available_commands_update is
 *   emitted, confirmation message is sent.
 * - busy guard: when a prompt is running, reload is refused with a clear
 *   message and piSession.reload() is NOT called.
 * - /reload appears in BUILTIN_COMMANDS and is therefore always advertised
 *   in available_commands_update emissions.
 */

import { describe, expect, test } from "bun:test";
import type { AgentSession } from "@earendil-works/pi-coding-agent";
import { PiAcpAgent } from "@pi-acp/acp/agent";
import { PiAcpSession } from "@pi-acp/acp/session";
import { asAgentConn, FakeAgentSession, FakeAgentSideConnection } from "../helpers/fakes";

type R = Record<string, unknown>;

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function createSessionWithFake(overrides?: Partial<{ cwd: string }>) {
	const conn = new FakeAgentSideConnection();
	const fake = new FakeAgentSession();
	const session = new PiAcpSession({
		sessionId: "s1",
		cwd: overrides?.cwd ?? process.cwd(),
		mcpServers: [],
		piSession: fake as unknown as AgentSession,
		conn: asAgentConn(conn),
	});
	return { session, conn, fake };
}

type AgentWithSessions = {
	sessions: { get: (_id: string) => PiAcpSession };
};

function createAgentWithSession(session: PiAcpSession) {
	const conn = new FakeAgentSideConnection();
	const agent = new PiAcpAgent(asAgentConn(conn));
	(agent as unknown as AgentWithSessions).sessions = {
		get: (_id: string) => session,
	};
	return { agent, conn };
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe("/reload command: success path", () => {
	test("calls piSession.reload()", async () => {
		const { session, fake } = createSessionWithFake();
		const { agent } = createAgentWithSession(session);

		const res = await agent.prompt({
			sessionId: "s1",
			prompt: [{ type: "text", text: "/reload" }],
		} as never);

		expect(res.stopReason).toBe("end_turn");
		expect(fake.reloadCount).toBe(1);
		expect(fake.prompts.length).toBe(0);
	});

	test("emits available_commands_update that includes 'reload'", async () => {
		const { session } = createSessionWithFake();
		const { agent, conn } = createAgentWithSession(session);

		await agent.prompt({
			sessionId: "s1",
			prompt: [{ type: "text", text: "/reload" }],
		} as never);

		const commandsUpdate = conn.updates.find(
			(u) => u.update.sessionUpdate === "available_commands_update",
		);
		expect(commandsUpdate).toBeDefined();
		const availableCommands = (commandsUpdate?.update as R)["availableCommands"] as Array<{
			name: string;
		}>;
		expect(Array.isArray(availableCommands)).toBe(true);
		expect(availableCommands.some((c) => c.name === "reload")).toBe(true);
	});

	test("emits a confirmation agent_message_chunk", async () => {
		const { session } = createSessionWithFake();
		const { agent, conn } = createAgentWithSession(session);

		await agent.prompt({
			sessionId: "s1",
			prompt: [{ type: "text", text: "/reload" }],
		} as never);

		const last = conn.updates.at(-1);
		const content = (last?.update as R)["content"] as R | undefined;
		expect(String(content?.["text"])).toMatch(
			/Reloaded extensions, skills, prompts, and context files/,
		);
	});
});

describe("/reload command: busy guard", () => {
	test("refuses reload while a prompt is running", async () => {
		const { session, fake } = createSessionWithFake();

		// Start a prompt that will not resolve until we manually emit agent_end.
		// This puts the session into promptRunning=true.
		const runningPrompt = session.prompt("still running");

		const { agent, conn } = createAgentWithSession(session);

		const res = await agent.prompt({
			sessionId: "s1",
			prompt: [{ type: "text", text: "/reload" }],
		} as never);

		expect(res.stopReason).toBe("end_turn");
		expect(fake.reloadCount).toBe(0);

		const last = conn.updates.at(-1);
		const content = (last?.update as R)["content"] as R | undefined;
		expect(String(content?.["text"])).toMatch(/Wait for the current response to finish/);

		// Resolve the hanging prompt to avoid an unhandled rejection.
		fake.emit({ type: "agent_end", messages: [] } as never);
		await runningPrompt;
	});
});
