import { AuthStage } from "@/components/auth-stage";

/** One stage for the screens before the app, so moving between them never reloads or flashes. */
export default function AuthLayout({ children }: { children: React.ReactNode }) {
  return <AuthStage>{children}</AuthStage>;
}
