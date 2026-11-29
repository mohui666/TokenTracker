import React, { createContext, useCallback, useEffect, useMemo, useState } from "react";
import {
  getCurrencySymbol,
  getInitialCurrency,
  getInitialExchangeRates,
  getRateFor,
  isValidRate,
  normalizeCurrency,
  persistCurrency,
} from "../../lib/currency";
import { isNativeEmbed, setNativeSetting } from "../../lib/native-bridge.js";

export const CurrencyContext = createContext(null);

function pushNative(currency, rate, symbol) {
  if (!isNativeEmbed()) return;
  setNativeSetting("currency", currency);
  setNativeSetting("currencySymbol", symbol);
  if (isValidRate(rate)) setNativeSetting("exchangeRate", rate);
}

export function CurrencyProvider({ children }) {
  const [currency, setCurrencyState] = useState(getInitialCurrency);
  const { rates, source: rateSource, fetchedAt: rateFetchedAt } = useMemo(getInitialExchangeRates, []);

  const setCurrency = useCallback(
    (value) => {
      const next = normalizeCurrency(value);
      setCurrencyState(next);
      persistCurrency(next);
      const rate = getRateFor(rates, next);
      const symbol = getCurrencySymbol(next);
      pushNative(next, rate, symbol);
    },
    [rates],
  );

  // Keep Swift side in sync with current selection + rate + symbol after
  // app relaunch (UserDefaults may diverge from localStorage).
  useEffect(() => {
    const rate = getRateFor(rates, currency);
    const symbol = getCurrencySymbol(currency);
    pushNative(currency, rate, symbol);
  }, [currency, rates]);

  const rate = useMemo(() => getRateFor(rates, currency), [rates, currency]);
  const symbol = useMemo(() => getCurrencySymbol(currency), [currency]);

  const value = useMemo(
    () => ({
      currency,
      rate,
      symbol,
      rates,
      rateSource,
      rateFetchedAt,
      setCurrency,
    }),
    [currency, rate, symbol, rates, rateSource, rateFetchedAt, setCurrency],
  );

  return <CurrencyContext.Provider value={value}>{children}</CurrencyContext.Provider>;
}
