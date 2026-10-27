import { createRouter, createWebHashHistory } from "vue-router";
export const router = createRouter({
  history: createWebHashHistory(),
  routes: [
    { path: "/workspaces", component: () => import("./pages/WorkspacesPage.vue") },
    { path: "/devices", redirect: "/workspaces" },
    { path: "/share/conversation/:token", component: () => import("./pages/SharedConversationPage.vue") },
    { path: "/share/:token", component: () => import("./pages/SharedArtifactPage.vue") },
    {path:"/tools",component:()=>import("./pages/ToolsPage.vue")},
    { path: "/", component: () => import("./pages/HomePage.vue") },
    { path: "/cloud", component: () => import("./pages/CloudAssistantPage.vue") },
    { path: "/projects", component: () => import("./pages/ProjectsPage.vue") },
    {
      path: "/projects/:id",
      component: () => import("./pages/ProjectDetail.vue"),
    },
    {
      path: "/task/:id",
      component: () => import("./pages/ConversationPage.vue"),
    },
    {
      path: "/market/:kind",
      component: () => import("./pages/MarketPage.vue"),
    },
    {
      path: "/schedules",
      component: () => import("./pages/SchedulesPage.vue"),
    },
    {
      path: "/inspiration",
      component: () => import("./pages/InspirationPage.vue"),
    },
    { path: "/settings/help", redirect: "/settings/general" },
    { path: "/settings/mcp", redirect: "/market/connectors" },
    {
      path: "/settings/:section?",
      component: () => import("./pages/SettingsPage.vue"),
    },
    { path: "/search", component: () => import("./pages/SearchPage.vue") },
    { path: "/:pathMatch(.*)*", redirect: "/" },
  ],
});
