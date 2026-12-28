import ts from "typescript-eslint";
export default [
  { ignores: ["**/dist/**", "node_modules/**"] },
  ...ts.configs.recommended,
  { rules: { "@typescript-eslint/no-explicit-any": "off" } },
];
