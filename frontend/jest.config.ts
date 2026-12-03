import type { Config } from "jest";

const config: Config = {
  testEnvironment: "node",
  transform: {
    "^.+\\.tsx?$": ["ts-jest", { tsconfig: { module: "commonjs" } }],
  },
  moduleNameMapper: {
    "^@/(.*)$": "<rootDir>/$1",
    // Stub the langfuse SDK so Jest's CJS transform never executes the
    // package's internal dynamic import() (which requires --experimental-vm-modules).
    "^langfuse$": "<rootDir>/__mocks__/langfuse.ts",
  },
  testMatch: ["**/__tests__/**/*.test.ts", "**/lib/__tests__/**/*.test.ts"],
};

export default config;
