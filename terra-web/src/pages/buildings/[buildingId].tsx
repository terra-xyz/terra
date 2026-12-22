export default function BuildingPublicPage({
  params,
}: {
  params: { buildingId: string }
}) {
  // TODO: Load building data from API when available
  return (
    <div className="p-6">
      <h1 className="text-2xl font-bold mb-4">Building Details</h1>
      <p className="text-gray-600">
        Building {params.buildingId} - under construction. Check back soon!
      </p>
      <a href="/" className="mt-4 inline-block px-4 py-2 rounded-md text-sm font-medium text-primary-600 hover:bg-primary-100 transition-colors">
        Go home
      </a>
    </div>
  )
}