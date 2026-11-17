import type { CapacitorConfig } from "@capacitor/cli";

const config: CapacitorConfig = {
  appId: "com.alliancecolis.pro",
  appName: "Alliance Colis Partners",
  webDir: "dist",
  android: {
    path: "android-pro",
  },
  plugins: { CapacitorHttp: { enabled: true } },
  server: {
    androidScheme: "https",
  },
};

export default config;
