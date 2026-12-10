import { useEffect, useState } from "react";
import {
  ActivityIndicator, Pressable, Text, TextInput, View,
} from "react-native";
import * as Location from "expo-location";
import { colors } from "../theme";
import { Icon } from "./ui";

const API_KEY = process.env.EXPO_PUBLIC_GEOAPIFY_API_KEY;
const MADURAI_BIAS = "78.1198,9.9252";

export default function LocationControls({ onSelect, selectedAddress }) {
  const [query, setQuery] = useState("");
  const [results, setResults] = useState([]);
  const [searching, setSearching] = useState(false);
  const [locating, setLocating] = useState(false);
  const [error, setError] = useState(null);

  useEffect(() => {
    const text = query.trim();
    if (text.length < 3 || !API_KEY) return undefined;

    const controller = new AbortController();
    const timer = setTimeout(async () => {
      setSearching(true);
      setError(null);
      try {
        const params = new URLSearchParams({
          text,
          format: "json",
          limit: "6",
          filter: "countrycode:in",
          bias: `proximity:${MADURAI_BIAS}`,
          apiKey: API_KEY,
        });
        const response = await fetch(
          `https://api.geoapify.com/v1/geocode/autocomplete?${params}`,
          { signal: controller.signal }
        );
        if (!response.ok) throw new Error("Address search is temporarily unavailable.");
        const data = await response.json();
        setResults((data.results || []).filter((item) => (
          Number.isFinite(item.lat) && Number.isFinite(item.lon) && item.formatted
        )));
      } catch (err) {
        if (err.name !== "AbortError") {
          setResults([]);
          setError(err.message || "Could not search addresses.");
        }
      } finally {
        if (!controller.signal.aborted) setSearching(false);
      }
    }, 350);

    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [query]);

  async function useCurrentLocation() {
    setLocating(true);
    setError(null);
    try {
      const permission = await Location.requestForegroundPermissionsAsync();
      if (permission.status !== "granted") {
        setError("Location permission was not granted. You can still search for an address.");
        return;
      }
      const position = await Location.getCurrentPositionAsync({
        accuracy: Location.Accuracy.Balanced,
      });
      const point = {
        lat: position.coords.latitude,
        lng: position.coords.longitude,
      };
      setQuery("");
      setResults([]);
      onSelect(point, "Current location");
    } catch {
      setError("Couldn't get your location. Check that device location is turned on.");
    } finally {
      setLocating(false);
    }
  }

  function choose(result) {
    const address = result.formatted;
    setQuery(address);
    setResults([]);
    onSelect({ lat: result.lat, lng: result.lon }, address);
  }

  return (
    <View style={{ gap: 10 }}>
      <View style={{
        minHeight: 50,
        flexDirection: "row",
        alignItems: "center",
        gap: 9,
        paddingHorizontal: 12,
        borderWidth: 1,
        borderColor: colors.line,
        borderRadius: 14,
        backgroundColor: colors.surface,
      }}>
        <Icon name="search" color={colors.muted} />
        <TextInput
          value={query}
          onChangeText={(value) => {
            setQuery(value);
            setResults([]);
            setError(null);
            if (value.trim().length < 3) setSearching(false);
          }}
          placeholder="Search an address, street or village"
          placeholderTextColor={colors.muted}
          accessibilityLabel="Search for an address"
          returnKeyType="search"
          style={{ flex: 1, minWidth: 0, color: colors.ink, fontSize: 15, paddingVertical: 12 }}
        />
        {searching && <ActivityIndicator color={colors.saffronInk} />}
      </View>

      {results.length > 0 && (
        <View style={{
          borderWidth: 1,
          borderColor: colors.line,
          borderRadius: 14,
          overflow: "hidden",
          backgroundColor: colors.surface,
        }}>
          {results.map((result, index) => (
            <Pressable
              key={`${result.place_id || result.formatted}-${index}`}
              onPress={() => choose(result)}
              accessibilityRole="button"
              accessibilityLabel={result.formatted}
              style={({ pressed }) => ({
                padding: 13,
                backgroundColor: pressed ? colors.ground : colors.surface,
                borderBottomWidth: index === results.length - 1 ? 0 : 1,
                borderBottomColor: colors.lineSoft,
                flexDirection: "row",
                alignItems: "center",
                gap: 10,
              })}
            >
              <Icon name="pin" color={colors.saffronInk} size={17} />
              <Text style={{ flex: 1, color: colors.ink, fontSize: 13, lineHeight: 18 }}>
                {result.formatted}
              </Text>
            </Pressable>
          ))}
        </View>
      )}

      <Text style={{ color: colors.muted, fontSize: 12, lineHeight: 17 }}>
        Your location is used only when you choose this action. Borewell does not track you in the background.
      </Text>

      <Pressable
        onPress={useCurrentLocation}
        disabled={locating}
        accessibilityRole="button"
        accessibilityLabel="Use my current location"
        style={({ pressed }) => ({
          minHeight: 44,
          paddingHorizontal: 14,
          borderRadius: 12,
          backgroundColor: pressed ? colors.saffronSoft : colors.ground,
          flexDirection: "row",
          alignItems: "center",
          justifyContent: "center",
          gap: 8,
          opacity: locating ? 0.65 : 1,
        })}
      >
        {locating
          ? <ActivityIndicator color={colors.saffronInk} />
          : <Icon name="pin" color={colors.saffronInk} size={17} />}
        <Text style={{ color: colors.ink, fontSize: 14, fontWeight: "600" }}>
          {locating ? "Finding your location…" : "Use my current location"}
        </Text>
      </Pressable>

      {!API_KEY && (
        <Text style={{ color: colors.red, fontSize: 12 }}>
          Address search needs EXPO_PUBLIC_GEOAPIFY_API_KEY in the app build configuration.
        </Text>
      )}
      {!!error && <Text accessibilityRole="alert" style={{ color: colors.red, fontSize: 12 }}>{error}</Text>}
      {!!selectedAddress && (
        <Text numberOfLines={2} style={{ color: colors.muted, fontSize: 12 }}>
          Selected: {selectedAddress}
        </Text>
      )}
    </View>
  );
}
