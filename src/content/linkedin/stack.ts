/**
 * Tech terms in job text → canonical names (spelled like the profile: "Node.js", "Tailwind CSS", "AWS S3").
 * Tech names in Hebrew listings are usually written in Latin letters, so one dictionary covers both.
 */

/** Canonical name → aliases, matched case-insensitively as whole tokens. Longer aliases win ("node.js" over "node"). */
const STACK: Record<string, string[]> = {
  TypeScript: ["typescript", "ts"],
  JavaScript: ["javascript", "js", "es6", "ecmascript", "vanilla js"],
  React: ["react", "react.js", "reactjs"],
  "React Native": ["react native"],
  "Next.js": ["next.js", "nextjs"],
  "Node.js": ["node", "node.js", "nodejs"],
  NestJS: ["nestjs", "nest.js"],
  Angular: ["angular", "angularjs", "angular.js"],
  Vue: ["vue", "vue.js", "vuejs", "nuxt"],
  Svelte: ["svelte", "sveltekit"],
  Express: ["express.js", "expressjs"],
  PostgreSQL: ["postgresql", "postgres"],
  MySQL: ["mysql"],
  SQL: ["sql", "t-sql"],
  NoSQL: ["nosql"],
  MongoDB: ["mongodb", "mongo", "mongoose"],
  Redis: ["redis"],
  Elasticsearch: ["elasticsearch", "elastic search", "opensearch"],
  DynamoDB: ["dynamodb"],
  BigQuery: ["bigquery", "big query"],
  Snowflake: ["snowflake"],
  Kafka: ["kafka"],
  RabbitMQ: ["rabbitmq"],
  GraphQL: ["graphql"],
  gRPC: ["grpc"],
  TypeORM: ["typeorm"],
  Prisma: ["prisma"],
  Playwright: ["playwright"],
  Cypress: ["cypress"],
  Jest: ["jest"],
  Selenium: ["selenium"],
  Strapi: ["strapi"],
  Auth0: ["auth0"],
  Firebase: ["firebase"],
  Supabase: ["supabase"],
  "Tailwind CSS": ["tailwind", "tailwindcss", "tailwind css"],
  CSS: ["css", "css3"],
  SCSS: ["scss", "sass"],
  HTML: ["html", "html5"],
  Redux: ["redux", "redux toolkit"],
  Zustand: ["zustand"],
  Webpack: ["webpack"],
  Vite: ["vite"],
  Docker: ["docker"],
  Kubernetes: ["kubernetes", "k8s"],
  Terraform: ["terraform"],
  Git: ["git"],
  "GitHub Actions": ["github actions"],
  "GitLab CI": ["gitlab ci", "gitlab"],
  Jenkins: ["jenkins"],
  "CI/CD": ["ci/cd", "ci cd", "cicd"],
  Turborepo: ["turborepo", "turbo repo"],
  Linux: ["linux"],
  AWS: ["aws", "amazon web services"],
  "AWS S3": ["aws s3", "amazon s3", "s3"],
  GCP: ["gcp", "google cloud", "google cloud platform"],
  Azure: ["azure"],
  "Azure DevOps": ["azure devops"],
  Shopify: ["shopify"],
  n8n: ["n8n"],
  "LLM/RAG": ["llm", "llms", "rag", "large language models", "large language model", "retrieval augmented generation", "retrieval-augmented generation"],
  microservices: ["microservices", "microservice", "micro-services", "micro services"],
  Python: ["python"],
  Django: ["django"],
  Flask: ["flask"],
  FastAPI: ["fastapi"],
  Java: ["java"],
  Spring: ["spring boot", "spring framework"],
  Kotlin: ["kotlin"],
  Scala: ["scala"],
  "C#": ["c#", "csharp", "c sharp"],
  ".NET": [".net", "dotnet", "asp.net", ".net core"],
  "C++": ["c++", "cpp"],
  PHP: ["php", "laravel", "symfony"],
  Ruby: ["ruby", "ruby on rails", "rails", "ror"],
  Rust: ["rust"],
  Elixir: ["elixir"],
};

/**
 * Tech names that are also common English words: matched only capitalized, and only in a list or after
 * "with/in/using/and/or" ("Node.js, Go and Python"), so "go to market" or "express yourself" don't count.
 */
const listWord = (word: string) =>
  new RegExp(`(?:(?<=[,/(|&]\\s*)|(?<=\\b(?:with|in|using|and|or)\\s+))${word}(?![\\w#+-])|\\b${word}(?=\\s*[,/)|&])`, "g");
const LIST_WORDS: [string, RegExp][] = [
  ["Go", listWord("Go")],
  ["Go", /\bgolang\b/gi],
  ["Express", listWord("Express")],
  ["Liquid", listWord("Liquid")],
  ["Swift", listWord("Swift")],
  ["REST", /\bREST(?:ful)?\b/g],
];

const ALIAS_TO_NAME = new Map<string, string>();
for (const [name, aliases] of Object.entries(STACK)) for (const alias of aliases) ALIAS_TO_NAME.set(alias, name);

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const ALIASES = [...ALIAS_TO_NAME.keys()].sort((a, b) => b.length - a.length).map(escape);
/** Whole token: no ASCII letter/digit/dot before, no letter/digit/#/+ after. Hebrew prefixes ("ב-React", "בReact") still match. */
const STACK_RE = new RegExp(`(?<![A-Za-z0-9_.])(?:${ALIASES.join("|")})(?![A-Za-z0-9_#+])`, "gi");

/** Canonical tech names in `text`, unique, in order of first mention. */
export function matchStack(text: string): string[] {
  const found: [number, string][] = [];
  for (const m of text.matchAll(STACK_RE)) found.push([m.index!, ALIAS_TO_NAME.get(m[0].toLowerCase())!]);
  for (const [name, re] of LIST_WORDS) for (const m of text.matchAll(re)) found.push([m.index!, name]);
  found.sort((a, b) => a[0] - b[0]);
  return [...new Set(found.map(([, name]) => name))];
}

/** Programming languages among the canonical names, for primaryLanguages. .NET counts: listings use it like a language. */
export const PROGRAMMING_LANGUAGES = new Set([
  "TypeScript", "JavaScript", "Python", "Java", "Kotlin", "Scala", "C#", ".NET", "C++", "Go", "PHP", "Ruby", "Rust",
  "Swift", "Elixir",
]);

/** Frameworks that imply a language: a listing asking for Django is a Python job even if it never says Python. */
export const IMPLIED_LANGUAGE: Record<string, string> = {
  "Node.js": "JavaScript",
  Express: "JavaScript",
  NestJS: "TypeScript",
  React: "JavaScript",
  "Next.js": "JavaScript",
  Angular: "TypeScript",
  Vue: "JavaScript",
  Spring: "Java",
  Django: "Python",
  Flask: "Python",
  FastAPI: "Python",
};
