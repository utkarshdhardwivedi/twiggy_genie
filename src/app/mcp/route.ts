import { NextRequest, NextResponse } from "next/server";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import { z } from "zod";
import { authenticateRequest, UserProfile } from "@/lib/services/auth";
import { getMenu, searchRestaurants } from "@/lib/services/catalog";
import { addToCart, viewCart } from "@/lib/services/cart";
import { cancelOrder, placeOrder, previewOrder, trackOrder } from "@/lib/services/orders";
import { ServiceError } from "@/lib/services/guardrails";

export const dynamic = "force-dynamic";

function okResult(data: Record<string, unknown>) {
  return {
    content: [{ type: "text" as const, text: JSON.stringify(data) }],
    structuredContent: data,
  };
}

const RestaurantOutputSchema = z.object({
  id: z.string(),
  name: z.string(),
  city: z.string(),
  cuisine: z.string(),
  lat: z.number(),
  lng: z.number(),
  rating: z.number(),
  open_hours: z.string(),
  is_open: z.boolean(),
  currently_open: z.boolean(),
  price_band: z.number(),
  travel_minutes: z.number(),
  estimated_eta_minutes: z.number(),
});

const DishOutputSchema = z.object({
  id: z.string(),
  restaurant_id: z.string(),
  name: z.string(),
  veg_type: z.enum(["veg", "egg", "nonveg"]),
  jain_friendly: z.boolean(),
  spice_level: z.number(),
  allergens: z.array(z.string()),
  price: z.number(),
  prep_minutes: z.number(),
  rating: z.number(),
  eta_minutes: z.number(),
  diet_ok: z.boolean(),
  allergen_safe: z.boolean(),
  blocked_reasons: z.array(z.string()),
});

const CartItemOutputSchema = z.object({
  dish_id: z.string(),
  name: z.string(),
  quantity: z.number(),
  unit_price: z.number(),
  line_total: z.number(),
  veg_type: z.string(),
  jain_friendly: z.boolean(),
  allergens: z.array(z.string()),
  prep_minutes: z.number(),
});

const CartOutputShape = {
  restaurant_id: z.string().nullable(),
  restaurant_name: z.string().nullable(),
  currently_open: z.boolean().nullable(),
  items: z.array(CartItemOutputSchema),
  total_items: z.number(),
  total_amount: z.number(),
  eta_minutes: z.number().nullable(),
  active_budget: z.number().nullable(),
};

const OrderOutputShape = {
  order_id: z.string(),
  restaurant_id: z.string(),
  restaurant_name: z.string(),
  items: z.array(CartItemOutputSchema),
  total_amount: z.number(),
  delivery_address: z.string(),
  eta_minutes: z.number(),
  status: z.enum([
    "PLACED",
    "ACCEPTED",
    "PREPARING",
    "OUT_FOR_DELIVERY",
    "DELIVERED",
    "CANCELLED",
  ]),
  can_cancel: z.boolean(),
  created_at: z.string(),
  cancelled_at: z.string().nullable(),
};

function errResult(err: unknown) {
  if (err instanceof ServiceError) {
    return {
      isError: true,
      content: [
        {
          type: "text" as const,
          text: JSON.stringify({
            error: err.message,
            code: err.code,
            details: err.details,
          }),
        },
      ],
    };
  }
  const message = err instanceof Error ? err.message : "Unknown error";
  return {
    isError: true,
    content: [{ type: "text" as const, text: JSON.stringify({ error: message }) }],
  };
}

function createMcpServerForUser(user: UserProfile): McpServer {
  const server = new McpServer({
    name: "twiggy-genie-mcp",
    version: "1.0.0",
  });

  server.registerTool(
    "search_restaurants",
    {
      description:
        "Search restaurants by city, cuisine, dish/name query, rating, price band, open status, or ETA.",
      inputSchema: {
        city: z.string().optional().describe("City name (defaults to user profile city)"),
        query: z.string().optional().describe("Restaurant name, cuisine, or dish keyword"),
        cuisine: z.string().optional().describe("Cuisine filter"),
        veg_only: z.boolean().optional().describe("Only restaurants with veg dishes"),
        max_price_band: z.number().int().min(1).max(4).optional(),
        min_rating: z.number().min(0).max(5).optional(),
        max_eta_minutes: z.number().int().positive().optional(),
        open_now: z.boolean().optional().describe("Only currently open restaurants"),
        limit: z.number().int().min(1).max(50).optional(),
      },
      outputSchema: {
        restaurants: z.array(RestaurantOutputSchema),
        total_matches: z.number(),
      },
    },
    async (args) => {
      try {
        return okResult(await searchRestaurants(user, args));
      } catch (err) {
        return errResult(err);
      }
    }
  );

  server.registerTool(
    "get_menu",
    {
      description:
        "Get a restaurant's menu by restaurant_id, annotated with user diet/allergen safety and ETA.",
      inputSchema: {
        restaurant_id: z.string().min(1).describe("Exact restaurant ID, e.g. R001"),
        safe_only: z
          .boolean()
          .optional()
          .describe("Filter out dishes that violate user diet or allergens"),
        max_price: z.number().positive().optional(),
        max_spice: z.number().int().min(0).max(5).optional(),
        query: z.string().optional().describe("Filter dishes by name"),
      },
      outputSchema: {
        restaurant: RestaurantOutputSchema,
        dishes: z.array(DishOutputSchema),
      },
    },
    async (args) => {
      try {
        return okResult(await getMenu(user, args));
      } catch (err) {
        return errResult(err);
      }
    }
  );

  server.registerTool(
    "add_to_cart",
    {
      description:
        "Set the quantity of a dish in the user's cart (quantity=0 removes the dish). Enforces diet, allergen, open-hours, and budget guardrails.",
      inputSchema: {
        dish_id: z.string().min(1).describe("Exact dish ID, e.g. D0001"),
        quantity: z
          .number()
          .int()
          .min(0)
          .max(50)
          .describe("Target quantity (0 removes the item)"),
      },
      outputSchema: CartOutputShape,
    },
    async (args) => {
      try {
        return okResult(
          (await addToCart(user, { dish_id: args.dish_id, quantity: args.quantity })) as unknown as Record<string, unknown>
        );
      } catch (err) {
        return errResult(err);
      }
    }
  );

  server.registerTool(
    "view_cart",
    {
      description: "View the current user's cart items, total amount, and ETA.",
      inputSchema: {},
      outputSchema: CartOutputShape,
    },
    async () => {
      try {
        return okResult((await viewCart(user)) as unknown as Record<string, unknown>);
      } catch (err) {
        return errResult(err);
      }
    }
  );

  server.registerTool(
    "preview_order",
    {
      description:
        "Preview the current cart and generate a single-use, expiring confirmation_id required by place_order.",
      inputSchema: {},
      outputSchema: {
        confirmation_id: z.string(),
        restaurant_id: z.string(),
        restaurant_name: z.string(),
        items: z.array(CartItemOutputSchema),
        total_amount: z.number(),
        eta_minutes: z.number(),
        delivery_address: z.string(),
        requires_second_confirmation: z.boolean(),
        confirmations_received: z.number(),
        expires_at: z.string(),
      },
    },
    async () => {
      try {
        return okResult((await previewOrder(user)) as unknown as Record<string, unknown>);
      } catch (err) {
        return errResult(err);
      }
    }
  );

  server.registerTool(
    "place_order",
    {
      description:
        "Place an order using a valid confirmation_id from preview_order. Orders above ₹2000 require two confirmations recorded server-side.",
      inputSchema: {
        confirmation_id: z.string().min(1).describe("confirmation_id from preview_order"),
        delivery_address: z.string().optional().describe("Optional delivery address override"),
      },
      outputSchema: OrderOutputShape,
    },
    async (args) => {
      try {
        return okResult((await placeOrder(user, args)) as unknown as Record<string, unknown>);
      } catch (err) {
        return errResult(err);
      }
    }
  );

  server.registerTool(
    "track_order",
    {
      description: "Track the live status of an order belonging to the authenticated user.",
      inputSchema: {
        order_id: z.string().min(1).describe("Order ID, e.g. ORD-1234ABCD"),
      },
      outputSchema: OrderOutputShape,
    },
    async (args) => {
      try {
        return okResult((await trackOrder(user, args.order_id)) as unknown as Record<string, unknown>);
      } catch (err) {
        return errResult(err);
      }
    }
  );

  server.registerTool(
    "cancel_order",
    {
      description: "Cancel an order while it is still PLACED or ACCEPTED.",
      inputSchema: {
        order_id: z.string().min(1).describe("Order ID to cancel"),
      },
      outputSchema: OrderOutputShape,
    },
    async (args) => {
      try {
        return okResult((await cancelOrder(user, args.order_id)) as unknown as Record<string, unknown>);
      } catch (err) {
        return errResult(err);
      }
    }
  );

  return server;
}

const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, DELETE, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, Authorization, mcp-session-id, Accept",
};

function withCors(res: Response): Response {
  const headers = new Headers(res.headers);
  for (const [k, v] of Object.entries(CORS_HEADERS)) {
    headers.set(k, v);
  }
  return new Response(res.body, {
    status: res.status,
    statusText: res.statusText,
    headers,
  });
}

async function handleMcpRequest(req: NextRequest): Promise<Response> {
  const user = await authenticateRequest(req);
  if (!user) {
    return withCors(
      NextResponse.json(
        {
          jsonrpc: "2.0",
          error: { code: -32001, message: "Unauthorized: valid Bearer token required" },
          id: null,
        },
        { status: 401 }
      )
    );
  }

  const server = createMcpServerForUser(user);
  const transport = new WebStandardStreamableHTTPServerTransport({
    sessionIdGenerator: undefined,
    enableJsonResponse: true,
  });

  await server.connect(transport);
  const response = await transport.handleRequest(req);
  return withCors(response);
}

export async function OPTIONS() {
  return new Response(null, { status: 204, headers: CORS_HEADERS });
}

export async function POST(req: NextRequest) {
  return handleMcpRequest(req);
}

export async function GET(req: NextRequest) {
  return handleMcpRequest(req);
}

export async function DELETE(req: NextRequest) {
  return handleMcpRequest(req);
}
