// The words and ways in of each portal. Only Customers and Workers can create an account themselves (`join`).
export const PORTAL = {
  customer: { login: ["Sign in", "Book and track home services."], register: ["Create your account", "Your details are used only for your bookings."], join: ["New to EasyFIX?", "Create account"] },
  worker: { heading: "Your Skills. Your Success.", caption: "Connect with customers, complete service requests and grow your earnings.", login: ["Worker sign in", "Receive and complete service jobs."], register: ["Worker registration", "Five short steps. An EasyFIX Agent then verifies your details."], join: ["New Worker?", "Register as a Worker"] },
  agent: { heading: "Build Trust. Deliver Quality.", caption: "Verify professionals and ensure reliable services in your community.", login: ["Agent sign in", "Verify and support Workers in your localities."] },
  admin: { heading: "Manage Smarter. Deliver Better.", caption: "Manage people, services and operations from one powerful platform.", login: ["Admin sign in", "Manage EasyFIX operations."], help: "Admin passwords are changed in the Admin portal, under Settings and Security." },
  "super-admin": { heading: "One Platform. Complete Control.", caption: "Oversee every location, administrator and payment from one place.", login: ["Super Admin sign in", "Manage the whole EasyFIX platform."], help: "Super Admin passwords are changed in the Super Admin portal, under Profile." },
};
