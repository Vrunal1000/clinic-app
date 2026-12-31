"use client";

import { Button } from "@/components/ui/button";

export const PrintButton = () => <Button className="no-print m-4" onClick={() => window.print()}>Print</Button>;
