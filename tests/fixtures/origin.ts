// Windows can reserve port 3000. Use the same origin for the preview and the mock API.
export const port = process.env.EACHID_TEST_PORT || "3000";
export const baseURL = "http://127.0.0.1:" + port;
