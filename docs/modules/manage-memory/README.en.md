# Long-term Memory and Reflection

Any application with a Streamable HTTP MCP client can use the memory gateway on its own. The host runs Hindsight OSS 1.3.1 and PostgreSQL. The application receives a reader token and calls `recall_memory(query)`. A new authorized session can reuse a confirmed preference and pick up a correction.

The host establishes project, subject, agent, and session branch scope. It controls confirmation, correction, forgetting, and which lessons become active. The model uses a read-only tool to retrieve currently visible memories. Session history, run records, and knowledge sources keep their own data contracts.

A gateway built from current source can track versions of supporting evidence. When evidence changes, the gateway suspends recall of affected experiences until the host reviews them. [Experience evidence and review](GUIDE.en.md#confirm-and-review-an-experience-by-evidence-version)

Build the gateway wheel from the current source and install it in the host's dedicated Python 3.12 environment with the 1.3.1 backend. [Component build instructions](../../../components/memory/README.md). The gateway's lifecycle is independent of the application, CLI, SDKs, knowledge and ontology services. Existing projects can still run the scripts in the [CoreMind 2.0.0 source ZIP](https://github.com/Eclipseic1848/CoreMind/releases/tag/v2.0.0).

The [integration guide](GUIDE.en.md) and [example](../../../examples/modules/manage-memory/README.en.md) explain access and the memory lifecycle. The [development SOP](SOP.en.md) defines the acceptance checks. The [module manifest](module.yaml) lists implementation and test paths.
