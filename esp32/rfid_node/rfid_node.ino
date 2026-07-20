/*
 * ============================================================
 *  XYPERA RFID NODE — ESP32 + MFRC522  (AUTO-MAPPING VERSION)
 * ============================================================
 *  Reads an RFID tag and sends the raw UID to the gateway.
 *  The SERVER handles UID → SKU mapping via tags.json.
 *  No re-flashing needed when you add new tags!
 *
 *  WIRING (ESP32 DevKit V1 - MFRC522 on VSPI):
 *  +--------------+-----------+
 *  | MFRC522 pin  | ESP32 pin |
 *  +--------------+-----------+
 *  | SDA / SS     | GPIO 5    |
 *  | SCK          | GPIO 18   |
 *  | MOSI         | GPIO 23   |
 *  | MISO         | GPIO 19   |
 *  | RST          | GPIO 22   |
 *  | 3.3V         | 3V3  (NOT 5V - kills the reader)
 *  | GND          | GND       |
 *  +--------------+-----------+
 *
 *  ARDUINO IDE SETUP:
 *  1. Boards Manager  -> install "esp32" by Espressif
 *  2. Library Manager -> install "MFRC522" by GithubCommunity
 *  3. Tools -> Board  -> "ESP32 Dev Module"
 *  4. Edit the 4 CONFIG lines below, then Upload.
 *
 *  TO ADD A NEW TAG:
 *  - Tap the tag, copy the UID from Serial Monitor
 *  - Add it to data/tags.json on your laptop — NO re-flashing needed!
 * ============================================================
 */

#include <WiFi.h>
#include <HTTPClient.h>
#include <SPI.h>
#include <MFRC522.h>

/* ---------------- CONFIG - EDIT THESE 4 LINES ---------------- */
const char* WIFI_SSID = "Airtel_Kansin";
const char* WIFI_PASS = "Kansin1216";
const char* GATEWAY   = "http://192.168.1.10:3000/api/scan"; // your laptop IP
const char* DIRECTION = "OUT";  // "OUT" = dispatch (stock decreases)
                                // "IN"  = goods inward (stock increases)
/* -------------------------------------------------------------- */

const char* READER_ID = "dock-02";
#define SS_PIN   5
#define RST_PIN  22
#define LED_PIN  2      // onboard LED blinks on successful scan

MFRC522 rfid(SS_PIN, RST_PIN);

String uidToHex(MFRC522::Uid *uid) {
  String s;
  for (byte i = 0; i < uid->size; i++) {
    if (uid->uidByte[i] < 0x10) s += "0";
    s += String(uid->uidByte[i], HEX);
  }
  s.toUpperCase();
  return s;
}

void connectWiFi() {
  WiFi.begin(WIFI_SSID, WIFI_PASS);
  Serial.print("Connecting to WiFi");
  while (WiFi.status() != WL_CONNECTED) { delay(400); Serial.print("."); }
  Serial.println("\nConnected! IP: " + WiFi.localIP().toString());
}

int postScan(const String &uid) {
  HTTPClient http;
  http.begin(GATEWAY);
  http.addHeader("Content-Type", "application/json");

  // Send raw UID — server looks up SKU automatically from tags.json
  String body = "{\"uid\":\"" + uid + "\","
                "\"dir\":\"" + String(DIRECTION) + "\","
                "\"qty\":1,"
                "\"reader\":\"" + READER_ID + "\"}";

  int code = http.POST(body);
  String response = http.getString();
  Serial.printf("POST %d : %s\n", code, response.c_str());
  http.end();
  return code;
}

void blink(int times, int ms) {
  for (int i = 0; i < times; i++) {
    digitalWrite(LED_PIN, HIGH); delay(ms);
    digitalWrite(LED_PIN, LOW);  delay(ms);
  }
}

void setup() {
  Serial.begin(115200);
  pinMode(LED_PIN, OUTPUT);
  SPI.begin();
  rfid.PCD_Init();
  connectWiFi();
  Serial.println("Xypera RFID node ready - tap a tag.");
  Serial.println("New tags will show UID here - add them to tags.json on laptop.");
}

void loop() {
  if (WiFi.status() != WL_CONNECTED) connectWiFi();  // auto-reconnect

  if (!rfid.PICC_IsNewCardPresent() || !rfid.PICC_ReadCardSerial()) {
    delay(60);
    return;
  }

  String uid = uidToHex(&rfid.uid);
  Serial.println("\nTag detected: " + uid);

  int code = postScan(uid);

  if (code == 200) {
    Serial.println("✓ Scan accepted - stock updated!");
    blink(1, 120);   // 1 blink = success
  } else if (code == 404) {
    Serial.println("! Unknown tag - copy UID above and add to tags.json on laptop");
    blink(5, 60);    // rapid blinks = unmapped tag
  } else {
    Serial.println("! Server error - check server is running");
    blink(3, 120);   // 3 blinks = server error
  }

  rfid.PICC_HaltA();
  rfid.PCD_StopCrypto1();
  delay(800);  // debounce
}
