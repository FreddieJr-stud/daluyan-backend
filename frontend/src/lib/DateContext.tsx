"use client";

import { createContext, useContext, useState, type ReactNode } from "react";

interface DateContextValue {
  dateFilter: string;
  setDateFilter: (date: string) => void;
}

const DateContext = createContext<DateContextValue>({
  dateFilter: "",
  setDateFilter: () => {},
});

export function DateProvider({ children }: { children: ReactNode }) {
  const [dateFilter, setDateFilter] = useState("");
  return (
    <DateContext.Provider value={{ dateFilter, setDateFilter }}>
      {children}
    </DateContext.Provider>
  );
}

export function useDateFilter() {
  return useContext(DateContext);
}
