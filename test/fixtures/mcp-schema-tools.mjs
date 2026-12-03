/** 两种传输使用同一份目录，区分协议版本和传输导致的行为差异。 */
export function schemaContractTools(inputSchema) {
  return [
    ...["integer", "number"].map((type) => ({
      name: `header_${type}`,
      inputSchema: {
        type: "object",
        properties: { value: { type, "x-mcp-header": "Count" } },
      },
    })),
    ...Object.entries({ echo: "urn:coremind:echo", invalid_uri: "bad_schema:echo" }).map(
      ([name, $id]) => ({
        name,
        inputSchema,
        outputSchema: { $id, type: "object", properties: { result: { type: "string" } } },
      }),
    ),
  ];
}
