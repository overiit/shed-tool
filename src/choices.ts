export type Choice = {
  model?: string;
  effort?: string;
  webSearch?: string;
  fallbackModel?: string;
};
export const models = [
  ["gpt-6.1-sol", "gpt-6-astra", "gpt-6-sol", "gpt-6-luna", "gpt-5.5"],
  ["sonnet", "opus", "haiku"],
];
export const efforts = ["low", "medium", "high", "xhigh"];
