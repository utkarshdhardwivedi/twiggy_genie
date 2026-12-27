import { NextRequest, NextResponse } from "next/server";
import { authenticateRequest } from "@/lib/services/auth";
import { viewCart } from "@/lib/services/cart";
import { listOrders } from "@/lib/services/orders";
import { createGenieStream, saveChatMessage, ToolTraceEntry } from "@/lib/agent/genie";

export const dynamic = "force-dynamic";

export async function POST(req: NextRequest) {
  const user = await authenticateRequest(req);
  if (!user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  let body: { message?: string; session_id?: string };
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }

  const message = typeof body?.message === "string" ? body.message.trim() : "";
  if (!message) {
    return NextResponse.json({ error: "message is required" }, { status: 400 });
  }

  const sessionId = typeof body?.session_id === "string" ? body.session_id : null;
  const encoder = new TextEncoder();

  const stream = new ReadableStream({
    async start(controller) {
      const send = (payload: unknown) => {
        controller.enqueue(encoder.encode(JSON.stringify(payload) + "\n"));
      };

      const toolCalls: ToolTraceEntry[] = [];
      try {
        const { session, result } = await createGenieStream(
          user,
          sessionId,
          message,
          (entry) => {
            toolCalls.push(entry);
            send({ type: "tool_trace", entry });
          }
        );

        send({ type: "session", session_id: session.id });

        let fullText = "";
        for await (const delta of result.textStream) {
          fullText += delta;
          send({ type: "text_delta", delta });
        }

        await saveChatMessage(session.id, "assistant", fullText, toolCalls);

        const [cart, orders] = await Promise.all([viewCart(user), listOrders(user)]);
        send({
          type: "done",
          session_id: session.id,
          text: fullText,
          toolCalls,
          cart,
          orders,
        });
      } catch (err) {
        send({
          type: "error",
          error: err instanceof Error ? err.message : "Chat failed",
        });
      } finally {
        controller.close();
      }
    },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "application/x-ndjson; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
    },
  });
}
