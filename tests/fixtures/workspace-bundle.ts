// Build a standalone UI fixture in memory. No auth override enters the Vite build.
import { resolve } from "node:path";
const result = await Bun.build({
  entrypoints: [resolve("apps/web/src/routes/workspace.tsx")],
  target: "browser",
  format: "esm",
  minify: true,
  define: {
    "import.meta.env.VITE_CLERK_PUBLISHABLE_KEY": JSON.stringify("fixture"),
    "import.meta.env.VITE_EACHID_API_URL": JSON.stringify(
      "http://127.0.0.1:3000",
    ),
    "process.env.NODE_ENV": JSON.stringify("production"),
  },
  plugins: [
    {
      name: "workspace-test",
      setup(builder) {
        builder.onResolve({ filter: /^@clerk\/react$/ }, () => ({
          path: "mock-clerk",
          namespace: "mock",
        }));
        builder.onLoad({ filter: /.*/, namespace: "mock" }, () => ({
          loader: "js",
          contents: `
      export const useAuth=()=>({isLoaded:true,isSignedIn:true,userId:"fixture",getToken:async()=>"fixture"});
      export const useUser=()=>({user:{externalAccounts:[]}});
      export const useReverification=fn=>fn;
      export const ClerkProvider=({children})=>children;
      export const SignIn=()=>null,UserButton=()=>null;
    `,
        }));
        builder.onResolve({ filter: /\?(url|raw)$/ }, () => ({
          path: "empty",
          namespace: "stub",
        }));
        builder.onLoad({ filter: /.*/, namespace: "stub" }, () => ({
          loader: "js",
          contents: 'export default "";',
        }));
        builder.onLoad(
          { filter: /routes[\\/]workspace\.tsx$/ },
          async (args) => ({
            loader: "tsx",
            contents:
              (await Bun.file(args.path).text()) +
              `
      import {createRootRoute,createRouter,RouterProvider} from "@tanstack/react-router";
      import {createRoot} from "react-dom/client";
      const root=createRootRoute();
      const child=Route.update({getParentRoute:()=>root,path:"/workspace"});
      const router=createRouter({routeTree:root.addChildren([child])});
      createRoot(document.getElementById("root")).render(<RouterProvider router={router}/>);
    `,
          }),
        );
      },
    },
  ],
});
if (!result.success) throw new AggregateError(result.logs);
await Bun.write(Bun.stdout, result.outputs[0]);
