import pytest
from backend.services.route_engine import route_engine
from backend.database.models import RiskLevel

def test_marine_route_calculation():
    # Mumbai to Goa
    routes = route_engine.calculate_marine_routes(
        orig_lat=18.9438,
        orig_lon=72.8389,
        dest_lat=15.4187,
        dest_lon=73.8010,
        origin_name="Mumbai Harbour",
        destination_name="Mormugao Port (Goa)"
    )
    assert len(routes) == 2
    
    alpha = routes[0]
    bravo = routes[1]

    assert alpha.total_distance_nm > 150.0
    assert bravo.total_distance_nm > 150.0
    assert len(alpha.waypoints) >= 4
    assert len(bravo.waypoints) >= 4
    assert bravo.safety_score >= alpha.safety_score
    assert "RECOMMENDED" in bravo.recommendation_verdict


def test_multi_stop_route_calculation():
    points = [
        (9.9656, 76.2425, "Cochin Port (Kochi)"),
        (15.4187, 73.8010, "Mormugao Port (Goa)"),
        (18.9438, 72.8389, "Mumbai Harbour"),
    ]
    routes = route_engine.calculate_multi_stop_routes(points)
    assert len(routes) == 2
    for r in routes:
        assert r.total_distance_nm > 400.0
        stop_wps = [w for w in r.waypoints if w.name.startswith("Stop 1:")]
        assert len(stop_wps) == 1
        assert "1 Stop" in r.route_name
