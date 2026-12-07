export type AnalyzerReading = { fat: string; snf?: string; clr?: string };
export interface ScaleAdapter {
  connect(): Promise<void>;
  readLitres(): Promise<string>;
  disconnect(): Promise<void>;
}
export interface AnalyzerAdapter {
  connect(): Promise<void>;
  readQuality(): Promise<AnalyzerReading>;
  disconnect(): Promise<void>;
}
export interface ReceiptPrinter {
  print(text: string): Promise<void>;
}
export function browserCapabilities(navigator: object) {
  return {
    serial: "serial" in navigator,
    usb: "usb" in navigator,
    bluetooth: "bluetooth" in navigator,
  };
}
