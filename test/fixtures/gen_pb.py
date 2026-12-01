"""Genera i feed GTFS-Realtime di riferimento per i test del decoder, con la libreria protobuf ufficiale.

Il decoder di index.html è scritto a mano: questi file, prodotti da un encoder indipendente,
servono a verificare che legga correttamente il formato. I timestamp sono fissi, quindi i file
si rigenerano solo se cambia il contenuto.

    pip install protobuf
    python3 test/fixtures/gen_pb.py
"""
import os
from google.protobuf import descriptor_pb2, descriptor_pool, message_factory

F = descriptor_pb2.FieldDescriptorProto
O, R = F.LABEL_OPTIONAL, F.LABEL_REPEATED
fd = descriptor_pb2.FileDescriptorProto(name="gtfsrt_sub.proto", package="t", syntax="proto2")


def msg(name, fields):
    m = fd.message_type.add(name=name)
    for fname, num, typ, label, tname in fields:
        f = m.field.add(name=fname, number=num, type=typ, label=label)
        if tname:
            f.type_name = ".t." + tname


# sottoinsieme di gtfs-realtime.proto con gli stessi numeri di campo
msg("FeedHeader", [("gtfs_realtime_version", 1, F.TYPE_STRING, O, None), ("timestamp", 3, F.TYPE_UINT64, O, None)])
msg("TripDescriptor", [("trip_id", 1, F.TYPE_STRING, O, None), ("route_id", 5, F.TYPE_STRING, O, None),
                       ("direction_id", 6, F.TYPE_UINT32, O, None)])
msg("VehicleDescriptor", [("id", 1, F.TYPE_STRING, O, None), ("label", 2, F.TYPE_STRING, O, None)])
msg("Position", [("latitude", 1, F.TYPE_FLOAT, O, None), ("longitude", 2, F.TYPE_FLOAT, O, None),
                 ("bearing", 3, F.TYPE_FLOAT, O, None), ("odometer", 4, F.TYPE_DOUBLE, O, None),
                 ("speed", 5, F.TYPE_FLOAT, O, None)])
msg("VehiclePosition", [("trip", 1, F.TYPE_MESSAGE, O, "TripDescriptor"), ("position", 2, F.TYPE_MESSAGE, O, "Position"),
                        ("current_stop_sequence", 3, F.TYPE_UINT32, O, None), ("current_status", 4, F.TYPE_INT32, O, None),
                        ("timestamp", 5, F.TYPE_UINT64, O, None), ("stop_id", 7, F.TYPE_STRING, O, None),
                        ("vehicle", 8, F.TYPE_MESSAGE, O, "VehicleDescriptor")])
msg("StopTimeEvent", [("delay", 1, F.TYPE_INT32, O, None), ("time", 2, F.TYPE_INT64, O, None)])
msg("StopTimeUpdate", [("stop_sequence", 1, F.TYPE_UINT32, O, None), ("arrival", 2, F.TYPE_MESSAGE, O, "StopTimeEvent"),
                       ("departure", 3, F.TYPE_MESSAGE, O, "StopTimeEvent"), ("stop_id", 4, F.TYPE_STRING, O, None)])
msg("TripUpdate", [("trip", 1, F.TYPE_MESSAGE, O, "TripDescriptor"), ("stop_time_update", 2, F.TYPE_MESSAGE, R, "StopTimeUpdate"),
                   ("vehicle", 3, F.TYPE_MESSAGE, O, "VehicleDescriptor"), ("timestamp", 4, F.TYPE_UINT64, O, None),
                   ("delay", 5, F.TYPE_INT32, O, None)])
msg("FeedEntity", [("id", 1, F.TYPE_STRING, O, None), ("trip_update", 3, F.TYPE_MESSAGE, O, "TripUpdate"),
                   ("vehicle", 4, F.TYPE_MESSAGE, O, "VehiclePosition")])
msg("FeedMessage", [("header", 1, F.TYPE_MESSAGE, O, "FeedHeader"), ("entity", 2, F.TYPE_MESSAGE, R, "FeedEntity")])

pool = descriptor_pool.DescriptorPool()
pool.Add(fd)
FeedMessage = message_factory.GetMessageClass(pool.FindMessageTypeByName("t.FeedMessage"))

TS = 1796000000
out = os.path.dirname(os.path.abspath(__file__))

vp = FeedMessage()
vp.header.gtfs_realtime_version = "2.0"
vp.header.timestamp = TS
# come nel feed TEP: vehicle.id è un numero d'ordine, label la matricola; trip_id assente
for i, (label, route, lat, lon, brg, spd, status, stop) in enumerate([
        ("5110", "7", 44.8010, 10.3270, 90.0, 6.5, 2, "S2"),
        ("1753", "", 44.8105, 10.3150, 270.0, None, None, "S2"),   # senza route_id, speed e stato
        ("1586", "7", 44.7920, 10.3400, 0.0, 0.0, 1, "S1")]):     # bearing 0
    v = vp.entity.add(id=f"e{i}").vehicle
    if route:
        v.trip.route_id = route
    v.position.latitude, v.position.longitude, v.position.bearing = lat, lon, brg
    v.position.odometer = 12345.5
    if spd is not None:
        v.position.speed = spd
    if status is not None:
        v.current_status = status
    v.stop_id = stop
    v.timestamp = TS
    v.vehicle.id = str(1000001 + i)
    v.vehicle.label = label
open(os.path.join(out, "vehicle_positions.pb"), "wb").write(vp.SerializeToString())

tu = FeedMessage()
tu.header.gtfs_realtime_version = "2.0"
tu.header.timestamp = TS
for i, (label, delay) in enumerate([("5110", 150), ("1753", -75)]):
    u = tu.entity.add(id=f"u{i}").trip_update
    u.vehicle.id = str(1000001 + i)
    u.vehicle.label = label
    u.timestamp = TS
    for j, sid in enumerate(["S1", "S2", "S3"]):
        s = u.stop_time_update.add(stop_sequence=j + 1, stop_id=sid)
        s.arrival.delay = delay
        s.arrival.time = TS + 120 + j * 240 + delay
open(os.path.join(out, "trip_updates.pb"), "wb").write(tu.SerializeToString())
print("scritti vehicle_positions.pb e trip_updates.pb in", out)
