import ErrorPage from "@/components/ui/ErrorPage";

export default function NotFound() {
  return <ErrorPage title="Page not found" text="This address does not exist, or the item was removed." />;
}
