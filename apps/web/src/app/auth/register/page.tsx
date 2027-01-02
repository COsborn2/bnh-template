import { RegisterForm } from "@/components/auth/register-form";
import { getSignInOptions } from "@/lib/sign-in-options";

export default async function RegisterPage() {
  const { google } = await getSignInOptions();
  return <RegisterForm google={google} />;
}
