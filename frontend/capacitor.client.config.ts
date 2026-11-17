import type { CapacitorConfig } from "@capacitor/cli";

const config: CapacitorConfig = {
  appId: "com.alliancecolis.client",
  appName: "Alliance Colis",
  webDir: "dist",
  android: {
    path: "android-client",
  },
  plugins: { CapacitorHttp: { enabled: true } },
  server: {
    androidScheme: "https",
  },
};

export default config;
