import { baseURL } from "./origin";
// Build a standalone UI fixture in memory. No auth override enters the Vite build.
import { resolve } from "node:path";
const result = await Bun.build({
  entrypoints: [resolve("apps/web/src/routes/workspace.tsx")],
  target: "browser",
  format: "esm",
  minify: true,
  define: {
    "import.meta.env.VITE_CLERK_PUBLISHABLE_KEY": JSON.stringify("fixture"),
    "import.meta.env.VITE_EACHID_API_URL": JSON.stringify(baseURL),
    "process.env.NODE_ENV": JSON.stringify("production"),
  },
  plugins: [
    {
      name: "workspace-test",
      setup(builder) {
        const clerkFixture = resolve("apps/web/src/mock-clerk.jsx");
        builder.onResolve({ filter: /^@clerk\/react$/ }, () => ({
          path: clerkFixture,
        }));
        builder.onLoad({ filter: /mock-clerk\.jsx$/ }, () => ({
          loader: "jsx",
          contents: `
      const getToken=async()=>"fixture";
      export const useAuth=()=>({isLoaded:true,isSignedIn:true,userId:"fixture",sessionId:"fixture-session",signOut:async ({redirectUrl})=>{window.__fixtureRedirect=redirectUrl},getToken});
      export const useUser=()=>({user:{externalAccounts:[]}});
      export const useReverification=(fn,options)=>async(...args)=>{
        const data=await fn(...args);
        if(data?.clerk_error?.reason!=="reverification-error") return data;
        return new Promise((_,reject)=>options.onNeedsReverification({cancel:()=>reject(new Error("Cancelled"))}));
      };
      export const SignInButton=({children})=>children;
      export const ClerkProvider=({children})=>children;
      export const SignIn=()=>null;
      import {useState} from "react";
      import {createPortal} from "react-dom";
      export function UserButton({userProfileProps}) {
        const [open,setOpen] = useState(false);
        const el = userProfileProps.appearance.elements;
        return <><button onClick={()=>setOpen(true)} aria-label="Manage account">A</button>
          {open && createPortal(
            <div className={el.modalBackdrop} style={{position:"fixed",inset:0,overflow:"auto",zIndex:100}}>
              <div role="dialog" className={el.modalContent} style={{height:704}}>
                <div><div className={el.cardBox} style={{display:"flex",height:704,width:880}}>
                  <div className={el.scrollBox} style={{flex:1}}>
                    <div className={el.pageScrollBox} style={{height:"100%"}}>
                      <div className={el.profilePageContent}>
                        <button onClick={()=>setOpen(false)}>Close modal</button>
                        <div className={el.profileSection}>Account settings</div>
                      </div>
                    </div>
                  </div>
                </div></div>
              </div>
            </div>, document.body)}
        </>;
      }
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
      import {createRootRoute,createRoute,createRouter,RouterProvider} from "@tanstack/react-router";
      import {BenchmarkStart} from "../components/benchmark-start";
      import {Exercise} from "../components/exercise";
      import {createRoot} from "react-dom/client";
      const root=createRootRoute();
      const child=Route.update({getParentRoute:()=>root,path:"/workspace"});
      const benchmark=createRoute({
        getParentRoute:()=>root,path:"/benchmark",
        component:()=> location.search ? <Exercise id={new URLSearchParams(location.search).get("id")}/> : <BenchmarkStart/>
      });
      const router=createRouter({routeTree:root.addChildren([child, benchmark])});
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
