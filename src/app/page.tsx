export default function HomePage() {
  return (
    <main style={{ maxWidth: 680, margin: "0 auto" }}>
      <h1>Twiggy Genie</h1>
      <p>
        Backend, remote MCP server (<code>/mcp</code>), and Genie chat agent are being built.
      </p>
      <p>
        Health check: <a href="/api/health">/api/health</a>
      </p>
    </main>
  );
}
