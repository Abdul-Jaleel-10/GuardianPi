import sys
if hasattr(sys.stdout, 'reconfigure'):
    sys.stdout.reconfigure(encoding='utf-8', errors='replace')
import urllib.request
import json

def test_all():
    print("1. Testing GET /api/stats")
    r = urllib.request.urlopen("http://127.0.0.1:5000/api/stats")
    stats = json.loads(r.read())
    print("   Total accidents:", stats["total_accidents"])
    print("   Total images:", stats["total_images"])
    print("   System status:", stats["system_status"])

    print("2. Testing GET /api/accidents")
    r = urllib.request.urlopen("http://127.0.0.1:5000/api/accidents")
    accidents = json.loads(r.read())["accidents"]
    print("   Received accidents count:", len(accidents))

    print("3. Testing GET /api/accidents/1")
    r = urllib.request.urlopen("http://127.0.0.1:5000/api/accidents/1")
    acc1 = json.loads(r.read())["accident"]
    print(f"   Accident #{acc1['id']} has {len(acc1['images'])} images and {len(acc1['timeline'])} timeline logs")

    print("4. Testing GET /api/images")
    r = urllib.request.urlopen("http://127.0.0.1:5000/api/images")
    images = json.loads(r.read())["images"]
    print("   Received total images count:", len(images))

    print("5. Testing GET /api/logs")
    r = urllib.request.urlopen("http://127.0.0.1:5000/api/logs?limit=5")
    logs = json.loads(r.read())["logs"]
    print(f"   Fetched {len(logs)} logs. Most recent: {logs[0]['event_type']} - {logs[0]['description']}")

    print("6. Testing GET /images/<filename>")
    first_img_url = "http://127.0.0.1:5000" + acc1["images"][0]["url"]
    r = urllib.request.urlopen(first_img_url)
    content = r.read()
    print(f"   Fetched image: {first_img_url}, Status: {r.status}, Bytes: {len(content)}")

    print("\nALL API ENDPOINTS TESTED AND VERIFIED SUCCESSFULLY!")

if __name__ == "__main__":
    test_all()
