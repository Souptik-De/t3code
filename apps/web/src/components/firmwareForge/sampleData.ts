/** Fixture circuits used to verify parsing and pin references in unit tests. */
export interface SampleCircuit {
  readonly id: string;
  readonly name: string;
  readonly board: string;
  readonly circuit: {
    readonly parts: ReadonlyArray<{
      id: string;
      type: string;
      left?: number;
      top?: number;
    }>;
    readonly connections: ReadonlyArray<readonly [string, string, string]>;
  };
}

export const SAMPLE_CIRCUITS: readonly SampleCircuit[] = [
  {
    id: "blink",
    name: "Blink",
    board: "Arduino Uno",
    circuit: {
      parts: [
        { id: "board", type: "wokwi-arduino-uno", left: 40, top: 60 },
        { id: "led1", type: "wokwi-led", left: 380, top: 90 },
        { id: "r1", type: "wokwi-resistor", left: 380, top: 200 },
      ],
      connections: [
        ["board:13", "r1:1", "orange"],
        ["r1:2", "led1:A", "orange"],
        ["led1:C", "board:GND", "black"],
      ],
    },
  },
  {
    id: "weather",
    name: "Weather sensor",
    board: "ESP32 DevKit V1",
    circuit: {
      parts: [
        { id: "board", type: "wokwi-esp32-devkit-v1", left: 40, top: 60 },
        { id: "sensor", type: "wokwi-dht22", left: 280, top: 60 },
        { id: "lcd", type: "wokwi-lcd1602", left: 40, top: 300 },
      ],
      connections: [
        ["board:D4", "sensor:SDA", "green"],
        ["sensor:VCC", "board:3V3", "red"],
        ["sensor:GND", "board:GND", "black"],
        ["board:D21", "lcd:SDA", "blue"],
        ["board:D22", "lcd:SCL", "yellow"],
      ],
    },
  },
];
