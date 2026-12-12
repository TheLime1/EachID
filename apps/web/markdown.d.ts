declare module "*.md" {
  const source: string;
  export default source;
}
declare module "virtual:eachid-guide" {
  const sections: Awaited<
    ReturnType<typeof import("./compile-guide").compileGuide>
  >;
  export default sections;
}
