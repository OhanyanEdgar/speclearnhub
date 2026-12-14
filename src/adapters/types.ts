export type BuiltInAgentId = "claude" | "copilot" | "antigravity" | "cursor" | "generic";

export interface CommandTemplate {
  template: string;
  /** One line shown where an agent lists its skills. */
  description: string;
}

/** The `/slx` commands and guardrails an adapter writes into a repository. */
export interface TemplateSet {
  commands: Record<string, CommandTemplate>;
  managedSection(extraLines?: string[]): string;
  cursor: { description: string; extraLines: string[] };
}

export interface AgentAdapter {
  id: BuiltInAgentId | (string & {});
  name: string;
  apply(projectRoot: string, templates?: TemplateSet): Promise<void>;
}

export interface AdapterRegistry {
  register(adapter: AgentAdapter): void;
  get(id: string): AgentAdapter | undefined;
  list(): AgentAdapter[];
}
