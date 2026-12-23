import ErrorPage from "@/components/ui/ErrorPage";

export default function ServerError() {
  return <ErrorPage title="Something went wrong" text="Linki could not open this page. Your data is not affected. Reload the page, or go back to the dashboard." />;
}
